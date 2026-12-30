// CRM quick wins — shared server helpers: plan gating, team access,
// per-account settings, audit trail, sending (text / buttons / template).
import { isCurrencyCode } from '@/lib/currencies'
import type { NextApiRequest, NextApiResponse } from 'next'
import axios from 'axios'
import { supabaseAdmin } from '@/lib/supabase'
import { getUserPlanOrThrow } from '@/lib/middleware'
import { requireAuth, type JWTPayload } from '@/lib/auth'
import { effectivePermissions, levelAllows, type PermGroup } from '@/lib/team-permissions'
import { isMissingDbObject, warnMissingOnce } from '@/lib/db-compat'
import { encryptSecret, decryptSecret } from '@/lib/secret-box'
import { GRAPH_BASE_URL, metaRecipient } from '@/lib/whatsapp'
import { checkSendAllowed, emitMessageSent, isInWindow, resolveProvider, sendTemplateWithFallback, smartSendWAWeb } from '@/lib/wa-smart-send'
import { insertMessage } from '@/lib/message-insert'
import { isMetaAuthError, markCloudInstanceAuthFailed } from '@/lib/instance-health'
import { newContact } from '../outgoing-webhooks'
import { wellFormedBody } from '@/lib/well-formed'

export type DB = ReturnType<typeof supabaseAdmin>
/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>

/* ── Plan ────────────────────────────────────────────────────────────────── */

export type QwFeature = 'allow_cod_confirm' | 'allow_receipt_ai' | 'allow_ads_attribution' | 'allow_wa_links'
export type QwLimit = 'max_cod_orders_month' | 'max_receipt_scans_month' | 'max_wa_links'
export interface QwPlan { name: string; features: Record<QwFeature, boolean>; limits: Record<QwLimit, number> }

const FEATURES: QwFeature[] = ['allow_cod_confirm', 'allow_receipt_ai', 'allow_ads_attribution', 'allow_wa_links']
const LIMITS: QwLimit[] = ['max_cod_orders_month', 'max_receipt_scans_month', 'max_wa_links']

/**
 * The account's quick-win features. A plan row without the columns (migration
 * 120 not applied) turns everything off; no Free plan configured at all (the
 * app's "don't block" case) turns everything on.
 */
export async function qwPlan(userId: string): Promise<QwPlan> {
  const plan = await getUserPlanOrThrow(userId)
  if (!plan) {
    return {
      name: '',
      features: Object.fromEntries(FEATURES.map(f => [f, true])) as QwPlan['features'],
      limits: Object.fromEntries(LIMITS.map(l => [l, -1])) as QwPlan['limits'],
    }
  }
  const limits = {} as QwPlan['limits']
  for (const l of LIMITS) {
    const n = parseInt(String(plan[l] ?? '0'), 10)
    limits[l] = Number.isFinite(n) ? (n < 0 ? -1 : n) : 0
  }
  return {
    name: String(plan.name || ''),
    features: Object.fromEntries(FEATURES.map(f => [f, plan[f] === true])) as QwPlan['features'],
    limits,
  }
}

export const withinLimit = (limit: number, used: number) => limit < 0 || used < limit

export function upgradeError(feature: QwFeature) {
  return { error: 'Your plan does not include this feature. Upgrade your plan to use it.', code: 'plan_feature', feature, upgrade_required: true }
}

export function monthStartIso(now = new Date()): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString()
}

/* ── Access ──────────────────────────────────────────────────────────────── */

/**
 * Signed-in owner / team admin / member with `group` at the level the method
 * needs (GET/HEAD = view, anything else = edit). Writes the 401/403 itself.
 */
export async function requireQwAccess(req: NextApiRequest, res: NextApiResponse, group: PermGroup, need?: 'view' | 'edit'): Promise<JWTPayload | null> {
  const user = await requireAuth(req, res)
  if (!user) return null
  const level = need || (['GET', 'HEAD', 'OPTIONS'].includes(String(req.method || 'GET').toUpperCase()) ? 'view' : 'edit')
  if (user.actualUserId && user.memberRole !== 'admin') {
    const perms = user.memberPermissions || effectivePermissions(user.memberRole || 'viewer', null)
    if (!levelAllows(perms[group], level)) {
      res.status(403).json({ error: 'Your team role does not allow this action', code: 'member_forbidden', role: user.memberRole || 'viewer' })
      return null
    }
  }
  return user
}

/** Missing table (migration 120 not applied) → 503 with a stable code. */
export function dbError(res: NextApiResponse, err: unknown, where: string) {
  if (isMissingDbObject(err)) {
    warnMissingOnce(`crm quick wins (${where})`, err)
    return res.status(503).json({ error: 'This feature is not set up on the server yet.', code: 'not_migrated' })
  }
  console.error(`[crm-qw] ${where}:`, (err as { message?: string })?.message || err)
  return res.status(500).json({ error: 'Something went wrong. Please try again.' })
}

/* ── Settings ────────────────────────────────────────────────────────────── */

export type Lang = 'ar' | 'en' | 'fr' | 'tr'
export const LANGS: Lang[] = ['ar', 'en', 'fr', 'tr']

export interface CodSettings {
  enabled: boolean
  sources: { woocommerce: boolean; wix: boolean; api: boolean }
  /** Treat unpaid Wix orders (offline / manual payment) as cash on delivery. */
  wix_unpaid_as_cod: boolean
  instance_id: string | null
  language: Lang | 'auto'
  default_country_code: string
  message: Partial<Record<Lang, string>>
  allow_reschedule: boolean
  reminder_after_minutes: number      // 0 = no reminder
  auto_cancel_after_hours: number     // 0 = never
  no_answer_action: 'cancel' | 'flag'
  flag_high_risk: boolean
  /** Cloud API, outside the 24h window: approved template with Confirm / Cancel quick replies. */
  template_name: string
  template_language: string
  push_to_store: boolean
  woo_status_confirmed: string
  woo_status_cancelled: string
  woo_status_no_answer: string
  cost_per_failed_delivery: number
  currency: string
}

export interface ReceiptSettings {
  enabled: boolean
  scope: 'open_orders' | 'all_images'
  auto_mark_paid: boolean
  auto_threshold: number
  match_window_days: number
  reply_on_match: boolean
  reply_on_review: boolean
  message_matched: Partial<Record<Lang, string>>
  message_review: Partial<Record<Lang, string>>
}

export interface AdsSettings {
  currency: string
  /** What counts as a conversion for ROI. */
  conversion: 'confirmed_or_paid' | 'paid'
}

export const DEFAULT_COD: CodSettings = {
  enabled: false,
  sources: { woocommerce: true, wix: true, api: true },
  wix_unpaid_as_cod: true,
  instance_id: null,
  language: 'auto',
  default_country_code: '',
  message: {},
  allow_reschedule: true,
  reminder_after_minutes: 180,
  auto_cancel_after_hours: 24,
  no_answer_action: 'flag',
  flag_high_risk: true,
  template_name: '',
  template_language: '',
  push_to_store: true,
  woo_status_confirmed: 'processing',
  woo_status_cancelled: 'cancelled',
  woo_status_no_answer: 'on-hold',
  cost_per_failed_delivery: 0,
  currency: '',
}

export const DEFAULT_RECEIPTS: ReceiptSettings = {
  enabled: false,
  scope: 'open_orders',
  auto_mark_paid: false,
  auto_threshold: 0.9,
  match_window_days: 14,
  reply_on_match: true,
  reply_on_review: true,
  message_matched: {},
  message_review: {},
}

export const DEFAULT_ADS: AdsSettings = { currency: '', conversion: 'confirmed_or_paid' }

const clampInt = (v: unknown, min: number, max: number, def: number) => {
  const n = Math.round(Number(v))
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def
}
const bool = (v: unknown, def: boolean) => (typeof v === 'boolean' ? v : def)
const text = (v: unknown, max: number, def = '') => (typeof v === 'string' ? v.slice(0, max) : def)
const WOO_STATUS = /^[a-z0-9_-]{2,40}$/
function langTexts(v: unknown, max: number): Partial<Record<Lang, string>> {
  const out: Partial<Record<Lang, string>> = {}
  if (v && typeof v === 'object') for (const l of LANGS) {
    const s = (v as Record<string, unknown>)[l]
    if (typeof s === 'string' && s.trim()) out[l] = s.slice(0, max)
  }
  return out
}

const codLanguage = (v: unknown) => {
  const [lang, region] = String(v ?? '').trim().split(/[_-]/)
  return region ? `${lang.toLowerCase()}_${region.toUpperCase()}` : lang.toLowerCase()
}
const wooStatus = (v: unknown) => String(v ?? '').trim().toLowerCase().replace(/^wc-/, '')
const currencyOf = (v: unknown) => text(v, 8).trim().toUpperCase()
const TEMPLATE_LANGUAGE = /^[a-z]{2,3}(_[A-Z]{2,4})?$/

/** The first field of a settings form that cannot be saved as typed, or null. */
export function invalidSetting(section: 'cod' | 'receipts' | 'ads', raw: unknown): string | null {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Row
  if (section === 'receipts') return null
  if (section === 'cod') {
    if (codLanguage(r.template_language) && !TEMPLATE_LANGUAGE.test(codLanguage(r.template_language))) return 'template_language'
    for (const k of ['woo_status_confirmed', 'woo_status_cancelled', 'woo_status_no_answer']) if (r[k] !== undefined && !WOO_STATUS.test(wooStatus(r[k]))) return k
  }
  return currencyOf(r.currency) && !isCurrencyCode(currencyOf(r.currency)) ? 'currency' : null
}

export function sanitizeCod(raw: unknown, base: CodSettings = DEFAULT_COD): CodSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Row
  const src = (r.sources && typeof r.sources === 'object' ? r.sources : {}) as Row
  return {
    enabled: bool(r.enabled, base.enabled),
    sources: {
      woocommerce: bool(src.woocommerce, base.sources.woocommerce),
      wix: bool(src.wix, base.sources.wix),
      api: bool(src.api, base.sources.api),
    },
    wix_unpaid_as_cod: bool(r.wix_unpaid_as_cod, base.wix_unpaid_as_cod),
    instance_id: typeof r.instance_id === 'string' && /^[0-9a-f-]{36}$/i.test(r.instance_id) ? r.instance_id : (r.instance_id === null ? null : base.instance_id),
    language: (['auto', ...LANGS] as string[]).includes(String(r.language)) ? r.language : base.language,
    default_country_code: String(r.default_country_code ?? base.default_country_code).replace(/\D/g, '').slice(0, 4),
    message: r.message !== undefined ? langTexts(r.message, 1000) : base.message,
    allow_reschedule: bool(r.allow_reschedule, base.allow_reschedule),
    reminder_after_minutes: r.reminder_after_minutes !== undefined ? clampInt(r.reminder_after_minutes, 0, 72 * 60, base.reminder_after_minutes) : base.reminder_after_minutes,
    auto_cancel_after_hours: r.auto_cancel_after_hours !== undefined ? clampInt(r.auto_cancel_after_hours, 0, 14 * 24, base.auto_cancel_after_hours) : base.auto_cancel_after_hours,
    no_answer_action: r.no_answer_action === 'cancel' || r.no_answer_action === 'flag' ? r.no_answer_action : base.no_answer_action,
    flag_high_risk: bool(r.flag_high_risk, base.flag_high_risk),
    template_name: r.template_name !== undefined ? text(r.template_name, 512).trim().replace(/[^a-z0-9_]/g, '') : base.template_name,
    template_language: r.template_language !== undefined ? (TEMPLATE_LANGUAGE.test(codLanguage(r.template_language)) ? codLanguage(r.template_language) : '') : base.template_language,
    push_to_store: bool(r.push_to_store, base.push_to_store),
    woo_status_confirmed: r.woo_status_confirmed !== undefined && WOO_STATUS.test(wooStatus(r.woo_status_confirmed)) ? wooStatus(r.woo_status_confirmed) : base.woo_status_confirmed,
    woo_status_cancelled: r.woo_status_cancelled !== undefined && WOO_STATUS.test(wooStatus(r.woo_status_cancelled)) ? wooStatus(r.woo_status_cancelled) : base.woo_status_cancelled,
    woo_status_no_answer: r.woo_status_no_answer !== undefined && WOO_STATUS.test(wooStatus(r.woo_status_no_answer)) ? wooStatus(r.woo_status_no_answer) : base.woo_status_no_answer,
    cost_per_failed_delivery: r.cost_per_failed_delivery !== undefined ? Math.max(0, Math.min(1e6, Number(r.cost_per_failed_delivery) || 0)) : base.cost_per_failed_delivery,
    currency: r.currency !== undefined ? text(r.currency, 8).toUpperCase().replace(/[^A-Z]/g, '') : base.currency,
  }
}

export function sanitizeReceipts(raw: unknown, base: ReceiptSettings = DEFAULT_RECEIPTS): ReceiptSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Row
  const th = Number(r.auto_threshold)
  return {
    enabled: bool(r.enabled, base.enabled),
    scope: r.scope === 'all_images' || r.scope === 'open_orders' ? r.scope : base.scope,
    auto_mark_paid: bool(r.auto_mark_paid, base.auto_mark_paid),
    auto_threshold: Number.isFinite(th) ? Math.min(1, Math.max(0.8, th)) : base.auto_threshold,
    match_window_days: r.match_window_days !== undefined ? clampInt(r.match_window_days, 1, 90, base.match_window_days) : base.match_window_days,
    reply_on_match: bool(r.reply_on_match, base.reply_on_match),
    reply_on_review: bool(r.reply_on_review, base.reply_on_review),
    message_matched: r.message_matched !== undefined ? langTexts(r.message_matched, 600) : base.message_matched,
    message_review: r.message_review !== undefined ? langTexts(r.message_review, 600) : base.message_review,
  }
}

export function sanitizeAds(raw: unknown, base: AdsSettings = DEFAULT_ADS): AdsSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Row
  return {
    currency: r.currency !== undefined ? text(r.currency, 8).toUpperCase().replace(/[^A-Z]/g, '') : base.currency,
    conversion: r.conversion === 'paid' || r.conversion === 'confirmed_or_paid' ? r.conversion : base.conversion,
  }
}

export interface QwSettingsRow {
  cod: CodSettings
  receipts: ReceiptSettings
  ads: AdsSettings
  woo: { store_url: string; consumer_key: string; has_secret: boolean }
  meta: { ad_account_id: string; has_token: boolean }
  raw: Row | null
}

/** Settings of an account (defaults when none saved / table missing). */
export async function loadSettings(db: DB, userId: string): Promise<QwSettingsRow> {
  const { data, error } = await db.from('crm_qw_settings').select('*').eq('user_id', userId).maybeSingle()
  if (error && !isMissingDbObject(error)) throw error
  const row = (data || null) as Row | null
  return {
    cod: sanitizeCod(row?.cod || {}),
    receipts: sanitizeReceipts(row?.receipts || {}),
    ads: sanitizeAds(row?.ads || {}),
    woo: { store_url: row?.woo_store_url || '', consumer_key: row?.woo_consumer_key || '', has_secret: !!row?.woo_consumer_secret_enc },
    meta: { ad_account_id: row?.meta_ad_account_id || '', has_token: !!row?.meta_ads_token_enc },
    raw: row,
  }
}

export async function saveSettings(db: DB, userId: string, patch: Row): Promise<void> {
  const { error } = await db.from('crm_qw_settings').upsert({ user_id: userId, ...patch, updated_at: new Date().toISOString() }, { onConflict: 'user_id' })
  if (error) throw error
}

const aad = (userId: string, field: string) => `crm-qw:${userId}:${field}`
export const sealSecret = (userId: string, field: string, plain: string) => encryptSecret(plain, aad(userId, field))
export const openSecret = (userId: string, field: string, stored: unknown) => decryptSecret(stored, aad(userId, field))

/* ── Audit ───────────────────────────────────────────────────────────────── */

export async function audit(db: DB, e: {
  userId: string; entity: 'order' | 'receipt' | 'link' | 'cost' | 'settings'; entityId?: string | null; action: string
  actorType?: 'system' | 'customer' | 'user' | 'api' | 'store'; actorId?: string | null; detail?: Row
}): Promise<void> {
  try {
    await db.from('crm_qw_audit').insert({
      user_id: e.userId, entity: e.entity, entity_id: e.entityId || null, action: e.action,
      actor_type: e.actorType || 'system', actor_id: e.actorId || null, detail: e.detail || {},
    })
  } catch { /* the audit trail never breaks the action */ }
}

/** Actor fields for a dashboard user (the team member when there is one). */
export const actorOf = (u: JWTPayload) => ({ actorType: 'user' as const, actorId: u.actualUserId || u.userId })

/* ── Instances & contacts ────────────────────────────────────────────────── */

/** The number to send from: the configured one, else the default connected, else any connected. */
export async function pickInstance(db: DB, userId: string, preferredId?: string | null): Promise<Row | null> {
  const { data } = await db.from('whatsapp_instances').select('*').eq('user_id', userId).order('created_at', { ascending: true }).limit(50)
  const rows = (data || []) as Row[]
  return (preferredId && rows.find(i => i.id === preferredId))
    || rows.find(i => i.is_default && i.status === 'connected')
    || rows.find(i => i.status === 'connected')
    || rows[0] || null
}

/** The shop's name for customers: the company, else the person. */
export async function storeName(db: DB, userId: string): Promise<string> {
  const { data } = await db.from('users').select('*').eq('id', userId).maybeSingle()
  return String((data as Row | null)?.company_name || (data as Row | null)?.name || '').slice(0, 80)
}

/** Finds the contact for a phone, creating it (with the columns in `added`) when missing (never fails the caller). */
export async function ensureContact(db: DB, userId: string, phone: string, name?: string | null, added: Row = {}): Promise<string | null> {
  try {
    const { data } = await db.from('contacts').select('id, name').eq('user_id', userId).in('phone', [phone, `+${phone}`]).limit(1)
    if (data?.[0]) {
      if (!data[0].name && name) await db.from('contacts').update({ name: name.slice(0, 200) }).eq('id', data[0].id)
      return data[0].id as string
    }
    const { data: created } = await db.from('contacts').insert({ user_id: userId, phone, name: name ? name.slice(0, 200) : null, tags: [], ...added }).select('id').maybeSingle()
    if (created) await newContact(userId, { id: created.id, phone, name }, 'order')
    return (created?.id as string) || null
  } catch {
    return null
  }
}

/* ── Sending ─────────────────────────────────────────────────────────────── */

export interface QwButton { id: string; title: string }
export interface QwSendResult { messageId: string | null; error?: string; method?: 'text' | 'buttons' | 'template' | 'wa_web' }

/**
 * Sends a bot message. Cloud API: interactive reply buttons inside the 24h
 * window, else the approved template (`template` with body parameters and
 * per-button payloads), else `outside_window`. WhatsApp Web: plain text (the
 * caller already wrote the numbered options into the text). Goes through the
 * plan / opt-out guard and stores the outbound message row.
 */
export async function sendBotMessage(p: {
  db: DB; userId: string; instance: Row; to: string; text: string; contactId: string | null
  buttons?: QwButton[]
  template?: { name: string; language?: string | null; bodyParams: string[]; buttonPayloads?: string[] }
  source: string
}): Promise<QwSendResult> {
  const { db, userId, instance, to } = p
  if (resolveProvider(instance) === 'wa_web') {
    const r = await smartSendWAWeb({ userId, instanceId: instance.id, to, text: p.text, contactId: p.contactId, source: p.source })
    return { messageId: r.messageId, error: r.error, method: 'wa_web' }
  }
  const guard = await checkSendAllowed(userId, to)
  if (!guard.allowed) return { messageId: null, error: guard.error || 'blocked' }
  const inWindow = await isInWindow(userId, to, instance.id)
  let messageId: string | null = null
  let method: QwSendResult['method'] = 'text'
  try {
    if (inWindow) {
      const client = axios.create({ baseURL: GRAPH_BASE_URL, headers: { Authorization: `Bearer ${instance.access_token}` }, transformRequest: wellFormedBody, timeout: 15000 })
      const body = p.buttons?.length
        ? {
            messaging_product: 'whatsapp', recipient_type: 'individual', ...metaRecipient(to), type: 'interactive',
            interactive: {
              type: 'button',
              body: { text: p.text.slice(0, 1024) },
              action: { buttons: p.buttons.slice(0, 3).map(b => ({ type: 'reply', reply: { id: b.id.slice(0, 256), title: b.title.slice(0, 20) } })) },
            },
          }
        : { messaging_product: 'whatsapp', recipient_type: 'individual', ...metaRecipient(to), type: 'text', text: { preview_url: false, body: p.text } }
      const { data } = await client.post(`/${instance.phone_number_id}/messages`, body)
      messageId = data?.messages?.[0]?.id || null
      method = p.buttons?.length ? 'buttons' : 'text'
    } else if (p.template?.name) {
      const components: unknown[] = []
      if (p.template.bodyParams.length) components.push({ type: 'body', parameters: p.template.bodyParams.map(text => ({ type: 'text', text })) })
      ;(p.template.buttonPayloads || []).forEach((payload, index) => {
        components.push({ type: 'button', sub_type: 'quick_reply', index: String(index), parameters: [{ type: 'payload', payload }] })
      })
      const { result } = await sendTemplateWithFallback({
        phoneNumberId: instance.phone_number_id, accessToken: instance.access_token, to,
        templateName: p.template.name, language: p.template.language || null, components,
      })
      messageId = result?.messages?.[0]?.id || null
      method = 'template'
    } else {
      return { messageId: null, error: 'outside_window' }
    }
  } catch (e: any) {
    if (isMetaAuthError(e)) await markCloudInstanceAuthFailed(instance.id, userId, e?.response?.data?.error?.message)
    console.error('[crm-qw] send failed:', e?.response?.data?.error?.message || e?.message)
    return { messageId: null, error: e?.response?.data?.error?.message || 'Send failed' }
  }
  if (messageId) {
    const saved = await insertMessage({
      user_id: userId, instance_id: instance.id, contact_id: p.contactId, wa_message_id: messageId,
      direction: 'outbound', type: 'text', content: p.text, status: 'sent',
      meta: { method, source: p.source, ...(method === 'template' ? { template: p.template?.name } : {}) },
    })
    if (!saved.error) {
      await emitMessageSent({
        userId, instanceId: instance.id, to, messageId, rowId: saved.id, contactId: p.contactId, type: 'text', content: p.text, source: p.source,
        method: method === 'buttons' ? 'interactive' : method || 'text', ...(method === 'template' ? { template: p.template?.name } : {}),
      })
    }
  }
  return { messageId, method }
}
