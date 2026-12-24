// Website lead capture (#26) + chat widget (#111) — server side.
//
// Every query is scoped to the account owner (user_id). Pure rules live in
// ./core.ts. Contacts, sources, custom fields, notes and deals go through the
// existing CRM helpers (upsertContactFromCustomer, recordContactSource,
// crm_field_definitions + contacts.variables, crm_notes, createDeal).
import type { NextApiRequest, NextApiResponse } from 'next'
import { createHash, randomBytes } from 'crypto'
import { supabaseAdmin } from '@/lib/supabase'
import { requireMemberAccess, type JWTPayload } from '@/lib/auth'
import { checkPlanLimit, getClientIp, hitRateLimit } from '@/lib/middleware'
import { isMissingDbObject } from '@/lib/db-compat'
import { upsertContactFromCustomer } from '@/lib/integrations/server'
import { recordContactSource } from '@/lib/crm/source'
import { createDeal, CrmError, assertCrmEnabled } from '@/lib/crm/deals'
import { resolveProvider, smartSend, smartSendWAWeb } from '@/lib/wa-smart-send'
import { getOnboardingPlan, PLAN_FEATURE_ERROR, type OnboardingPlan } from '@/lib/onboarding/plan'
import type { OnboardingPlanFeature } from '@/lib/onboarding/plan-fields'
import {
  RL, randomFrom, sanitizeButtonConfig, sanitizeChatConfig, sanitizeStyle, utmSummary, validateSubmission, welcomeMessage,
  type ButtonConfig, type ChatConfig, type CrmFieldDef, type FormField, type FormStyle, type Utm, type ValueError,
} from './core'

export type DB = ReturnType<typeof supabaseAdmin>

// ── Errors ────────────────────────────────────────────────────────────────────

export class NotMigrated extends Error { constructor() { super('not_migrated') } }

/** Throws NotMigrated for a missing table/column, rethrows other DB errors. */
export function check<T>(r: { data: T; error: unknown }): T {
  if (r.error) {
    if (isMissingDbObject(r.error)) throw new NotMigrated()
    throw new Error((r.error as { message?: string })?.message || 'db error')
  }
  return r.data
}

export function sendError(res: NextApiResponse, e: unknown) {
  if (e instanceof NotMigrated) return res.status(503).json({ error: 'Lead capture is not set up on this server yet', code: 'not_migrated' })
  console.error('[lead-capture] error:', (e as Error)?.message)
  return res.status(500).json({ error: 'Something went wrong' })
}

export const str = (v: unknown, max = 500): string => (typeof v === 'string' ? v.trim().slice(0, max) : '')

// ── Dashboard access ──────────────────────────────────────────────────────────

export interface Ctx { user: JWTPayload; db: DB; userId: string; actorId: string; plan: OnboardingPlan }

/**
 * requireMemberAccess('lead_capture') + the plan (and `feature` when given).
 * Writes the 401/403/503 response itself and returns null when refused.
 */
export async function requireLeadCapture(req: NextApiRequest, res: NextApiResponse, opts: { feature?: OnboardingPlanFeature; write?: boolean } = {}): Promise<Ctx | null> {
  const user = await requireMemberAccess(req, res, 'lead_capture', opts.write === undefined ? {} : { write: opts.write })
  if (!user) return null
  let plan: OnboardingPlan
  try {
    plan = await getOnboardingPlan(user.userId)
  } catch (e) {
    console.error('[lead-capture] plan lookup failed:', (e as Error)?.message)
    res.status(503).json({ error: 'Could not check your plan, please try again.', code: 'plan_unavailable' })
    return null
  }
  if (opts.feature && !plan.features[opts.feature]) { res.status(403).json(PLAN_FEATURE_ERROR(opts.feature)); return null }
  return { user, db: supabaseAdmin(), userId: user.userId, actorId: user.actualUserId || user.userId, plan }
}

// ── Rows ──────────────────────────────────────────────────────────────────────

export interface EmbedRow {
  user_id: string; public_key: string; allowed_domains: string[]; instance_id: string | null; wa_phone: string | null
  button_enabled: boolean; button_config: unknown; chat_enabled: boolean; chat_config: unknown; created_at: string; updated_at: string
}
export interface FormRow {
  id: string; user_id: string; public_id: string; name: string; fields: unknown; create_deal: boolean
  pipeline_id: string | null; stage_id: string | null; deal_title: string | null; tags: string[]
  welcome_enabled: boolean; welcome_text: string | null; instance_id: string | null; consent_text: string | null
  submit_label: string | null; success_message: string | null; redirect_url: string | null; style: unknown
  is_active: boolean; submissions_count: number; last_submission_at: string | null; created_by: string | null
  created_at: string; updated_at: string
}

export const newPublicKey = () => randomFrom(randomBytes(24), 24)
export const newPublicId = () => randomFrom(randomBytes(14), 14)

/** The account's embed row, created (with a fresh public key) on first use. */
export async function ensureEmbed(db: DB, userId: string): Promise<EmbedRow> {
  const existing = check(await db.from('site_embeds').select('*').eq('user_id', userId).maybeSingle()) as EmbedRow | null
  if (existing) return existing
  const row = check(await db.from('site_embeds').upsert({ user_id: userId, public_key: newPublicKey() }, { onConflict: 'user_id', ignoreDuplicates: true }).select('*').maybeSingle()) as EmbedRow | null
  if (row) return row
  return check(await db.from('site_embeds').select('*').eq('user_id', userId).single()) as EmbedRow
}

export function embedOut(e: EmbedRow) {
  return {
    public_key: e.public_key, allowed_domains: e.allowed_domains || [], instance_id: e.instance_id, wa_phone: e.wa_phone,
    button_enabled: e.button_enabled, button_config: sanitizeButtonConfig(e.button_config) as ButtonConfig,
    chat_enabled: e.chat_enabled, chat_config: sanitizeChatConfig(e.chat_config) as ChatConfig, updated_at: e.updated_at,
  }
}

export const formFields = (f: Pick<FormRow, 'fields'>): FormField[] => (Array.isArray(f.fields) ? f.fields as FormField[] : [])

/** A form as the dashboard and the API see it. */
export function formOut(f: FormRow) {
  return {
    id: f.id, public_id: f.public_id, name: f.name, fields: formFields(f), create_deal: f.create_deal,
    pipeline_id: f.pipeline_id, stage_id: f.stage_id, deal_title: f.deal_title, tags: f.tags || [],
    welcome_enabled: f.welcome_enabled, welcome_text: f.welcome_text, instance_id: f.instance_id, consent_text: f.consent_text,
    submit_label: f.submit_label, success_message: f.success_message, redirect_url: f.redirect_url,
    style: sanitizeStyle(f.style) as FormStyle, is_active: f.is_active, submissions_count: f.submissions_count,
    last_submission_at: f.last_submission_at, created_at: f.created_at, updated_at: f.updated_at,
  }
}

/** What the public embed gets: no ids, pipelines, numbers or welcome text. */
export function publicFormOut(f: FormRow) {
  const style = sanitizeStyle(f.style)
  return {
    id: f.public_id,
    fields: formFields(f).map(x => ({ key: x.key, label: x.label, type: x.type, required: x.required, placeholder: x.placeholder || '', options: x.options || [] })),
    consent: f.welcome_enabled && f.instance_id ? (f.consent_text || '') : null,
    submit_label: f.submit_label || '',
    success_message: f.success_message || '',
    style,
  }
}

export async function countActiveForms(db: DB, userId: string): Promise<number> {
  const r = await db.from('lead_forms').select('id', { count: 'exact', head: true }).eq('user_id', userId).eq('is_active', true)
  check(r)
  return r.count || 0
}

export async function crmFieldDefs(db: DB, userId: string): Promise<CrmFieldDef[]> {
  const { data, error } = await db.from('crm_field_definitions').select('key, label, type, options').eq('user_id', userId).order('position')
  if (error) { if (!isMissingDbObject(error)) console.error('[lead-capture] field defs:', error.message); return [] }
  return (data || []) as CrmFieldDef[]
}

const CONNECTED = ['connected', 'active', 'open', 'ready']
const INSTANCE_COLS = 'id, user_id, instance_type, type, status, phone_number, phone_number_id, access_token, display_name'
export interface InstanceRow { id: string; user_id: string; instance_type?: string; type?: string; status?: string | null; phone_number?: string | null; phone_number_id?: string | null; access_token?: string | null; display_name?: string | null }

/** The account's number `id` when it is connected (never another number). */
export async function connectedInstance(db: DB, userId: string, id: string | null | undefined): Promise<InstanceRow | null> {
  if (!id) return null
  const { data } = await db.from('whatsapp_instances').select(INSTANCE_COLS).eq('id', id).eq('user_id', userId).maybeSingle()
  const inst = data as InstanceRow | null
  return inst && CONNECTED.includes(String(inst.status || '')) ? inst : null
}

export async function listInstances(db: DB, userId: string) {
  const { data } = await db.from('whatsapp_instances').select('id, display_name, phone_number, instance_type, status').eq('user_id', userId).order('created_at')
  return (data || []) as { id: string; display_name: string | null; phone_number: string | null; instance_type: string | null; status: string | null }[]
}

/** Owns an instance id (for settings writes). */
export async function ownsInstance(db: DB, userId: string, id: string): Promise<boolean> {
  const { data } = await db.from('whatsapp_instances').select('id').eq('id', id).eq('user_id', userId).maybeSingle()
  return !!data
}

// ── Public request helpers ────────────────────────────────────────────────────

/** Salted hash of the visitor IP (rotates daily; the raw IP is never stored). */
export function visitorHash(req: NextApiRequest): string {
  const day = new Date().toISOString().slice(0, 10)
  return createHash('sha256').update(`lead-capture|${getClientIp(req)}|${day}|${process.env.JWT_SECRET || 'wabek'}`).digest('hex').slice(0, 32)
}

/** Body of a public POST: JSON, or a JSON string (text/plain avoids a CORS preflight; sendBeacon). */
export function bodyOf(req: NextApiRequest): Record<string, unknown> {
  const b = req.body
  if (typeof b === 'string') {
    if (b.length > 20_000) return {}
    try { const j = JSON.parse(b); return j && typeof j === 'object' && !Array.isArray(j) ? j : {} } catch { return {} }
  }
  return b && typeof b === 'object' && !Array.isArray(b) ? b as Record<string, unknown> : {}
}

/** Public CORS: any site may call these endpoints, never with credentials. */
export function publicCors(req: NextApiRequest, res: NextApiResponse, methods: string): boolean {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', `${methods},OPTIONS`)
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
  res.setHeader('Access-Control-Max-Age', '86400')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  if (req.method === 'OPTIONS') { res.status(204).end(); return true }
  return false
}

/** A limiter from core.RL; false (and 429 written) when over. */
export async function limit(res: NextApiResponse, l: { key: string; max: number; windowS: number }): Promise<boolean> {
  if (await hitRateLimit(l.key, l.max, l.windowS)) return true
  res.setHeader('Retry-After', String(l.windowS))
  res.status(429).json({ error: 'Too many requests', code: 'rate_limited' })
  return false
}

/** The page's host for the allowed-domains check: the Origin header, else the page URL sent by the script. */
export function requestHost(req: NextApiRequest, pageUrl: unknown): string {
  const origin = typeof req.headers.origin === 'string' && req.headers.origin !== 'null' ? req.headers.origin : ''
  const from = (u: string) => { try { return new URL(u).hostname.toLowerCase() } catch { return '' } }
  return from(origin) || (typeof pageUrl === 'string' ? from(pageUrl) : '')
}

// ── Contacts, notes ───────────────────────────────────────────────────────────

/** Contact by phone (created within the plan's contact limit; null when the limit is reached). */
export async function upsertLeadContact(db: DB, userId: string, c: { phone: string; name?: string | null; email?: string | null; tags?: string[] }): Promise<string | null> {
  return upsertContactFromCustomer(db, userId, { phone: c.phone, name: c.name || undefined, email: c.email || undefined, tags: c.tags || [] }, {
    checkLimit: async () => (await checkPlanLimit(userId, 'contacts')).allowed,
  })
}

/** Merge CRM custom field values into contacts.variables (same store as the CRM contact editor). */
export async function setContactVariables(db: DB, userId: string, contactId: string, values: Record<string, string>): Promise<void> {
  if (!Object.keys(values).length) return
  const { data } = await db.from('contacts').select('variables').eq('id', contactId).eq('user_id', userId).maybeSingle()
  const vars: Record<string, unknown> = { ...((data as { variables?: Record<string, unknown> } | null)?.variables || {}) }
  for (const [k, v] of Object.entries(values)) {
    if (['__proto__', 'constructor', 'prototype'].includes(k)) continue
    if (!(k in vars) && Object.keys(vars).length >= 100) continue
    vars[k] = v
  }
  await db.from('contacts').update({ variables: vars, updated_at: new Date().toISOString() }).eq('id', contactId).eq('user_id', userId)
}

export async function addContactNote(db: DB, userId: string, contactId: string, body: string): Promise<void> {
  const text = body.trim().slice(0, 5000)
  if (!text) return
  const { error } = await db.from('crm_notes').insert({ user_id: userId, contact_id: contactId, author_id: null, body: text })
  if (error && !isMissingDbObject(error)) console.error('[lead-capture] note failed:', error.message)
}

// ── Form submission (embed and API) ──────────────────────────────────────────

export interface SubmitInput {
  values: unknown
  consent: boolean
  pageUrl: string | null
  referrer: string | null
  utm: Utm
  ipHash: string | null
  via: 'embed' | 'api'
}
export type SubmitResult =
  | { ok: true; submissionId: string; contactId: string | null; dealId: string | null; welcome: 'none' | 'sent' | 'failed' | 'skipped' }
  | { ok: false; errors: Record<string, ValueError> }

const YES_NO: Record<string, { yes: string; no: string }> = { en: { yes: 'yes', no: 'no' }, ar: { yes: 'نعم', no: 'لا' }, fr: { yes: 'oui', no: 'non' }, tr: { yes: 'evet', no: 'hayır' } }
const NOTE_TITLE: Record<string, string> = { en: 'Website form', ar: 'نموذج الموقع', fr: 'Formulaire du site', tr: 'Web sitesi formu' }

/**
 * Validate and store one submission: contact (source 'form', tags, custom
 * fields, note), optional deal, the submission row and — only with consent,
 * from the form's own connected number, rate-limited, never to opted-out
 * contacts — the WhatsApp welcome message.
 */
export async function submitLead(db: DB, form: FormRow, input: SubmitInput): Promise<SubmitResult> {
  const userId = form.user_id
  const defs = await crmFieldDefs(db, userId)
  const { data: owner } = await db.from('users').select('language').eq('id', userId).maybeSingle()
  const lang = String((owner as { language?: string } | null)?.language || 'en')
  const v = validateSubmission(formFields(form), input.values, defs, YES_NO[lang] || YES_NO.en)
  if (!v.ok) return { ok: false, errors: v.errors }
  const r = v.result

  let contactId: string | null = null
  try {
    contactId = await upsertLeadContact(db, userId, { phone: r.contact.phone, name: r.contact.name, email: r.contact.email, tags: form.tags || [] })
  } catch (e) {
    console.error('[lead-capture] contact failed:', (e as Error)?.message)
  }
  if (contactId) {
    await recordContactSource(db, userId, [contactId], 'form', {
      form: form.name, form_id: form.id, channel: input.via === 'api' ? 'api' : 'lead_form',
      ...(input.utm.utm_source ? { utm_source: input.utm.utm_source } : {}),
      ...(input.utm.utm_campaign ? { utm_campaign: input.utm.utm_campaign } : {}),
    })
    try { await setContactVariables(db, userId, contactId, r.variables) } catch (e) { console.error('[lead-capture] fields failed:', (e as Error)?.message) }
    const extra = [input.pageUrl ? input.pageUrl.slice(0, 500) : '', utmSummary(input.utm)].filter(Boolean)
    if (r.notes.length || extra.length) {
      await addContactNote(db, userId, contactId, [`${NOTE_TITLE[lang] || NOTE_TITLE.en}: ${form.name}`, '', ...r.notes, ...(extra.length ? ['', ...extra] : [])].join('\n'))
    }
  }

  // Deal in the chosen pipeline / stage (plan limits respected by createDeal).
  let dealId: string | null = null
  if (contactId && form.create_deal && form.pipeline_id) {
    try {
      await assertCrmEnabled(userId)
      const title = (form.deal_title || '').replace(/\{name\}/g, r.contact.name || '').replace(/\{form\}/g, form.name).trim() || `${r.contact.name || r.contact.phone} · ${form.name}`
      const deal = await createDeal(userId, null, {
        title: title.slice(0, 200), pipeline_id: form.pipeline_id, ...(form.stage_id ? { stage_id: form.stage_id } : {}), contact_id: contactId,
      }, { source: 'form' })
      dealId = deal.id
    } catch (e) {
      if (!(e instanceof CrmError)) console.error('[lead-capture] deal failed:', (e as Error)?.message)
    }
  }

  const ins = check(await db.from('lead_form_submissions').insert({
    user_id: userId, form_id: form.id, contact_id: contactId, deal_id: dealId, data: r.data, utm: input.utm,
    page_url: input.pageUrl ? input.pageUrl.slice(0, 2000) : null, referrer: input.referrer ? input.referrer.slice(0, 2000) : null,
    ip_hash: input.ipHash, consent: !!input.consent, welcome_status: 'none',
  }).select('id').single()) as { id: string }
  await db.rpc('capture_count', { p_kind: 'lead_form', p_id: form.id })

  // WhatsApp welcome.
  let welcome: 'none' | 'sent' | 'failed' | 'skipped' = 'none'
  if (form.welcome_enabled && form.welcome_text) {
    welcome = await sendWelcome(db, form, { consent: input.consent, phone: r.contact.phone, name: r.contact.name, contactId })
    await db.from('lead_form_submissions').update({ welcome_status: welcome }).eq('id', ins.id)
  }
  // CRM journeys started by "form submitted" (and enrolments waiting for it). Never breaks the submission.
  if (contactId) {
    try {
      const { fireJourneyEvent } = await import('@/lib/journeys/runtime')
      await fireJourneyEvent(userId, { type: 'form_submitted', data: { form_id: form.id, form: form.name, submission_id: ins.id } }, { contactId })
    } catch (e) {
      console.warn('[lead-capture] journey event failed:', (e as Error)?.message)
    }
  }
  return { ok: true, submissionId: ins.id, contactId, dealId, welcome }
}

async function sendWelcome(db: DB, form: FormRow, p: { consent: boolean; phone: string; name: string | null; contactId: string | null }): Promise<'sent' | 'failed' | 'skipped'> {
  if (!p.consent || !form.instance_id || !form.welcome_text) return 'skipped'
  const userId = form.user_id
  // Never to opted-out / blocked contacts (smartSend checks too).
  const { data: c } = await db.from('contacts').select('opted_out, is_blocked').eq('user_id', userId).eq('phone', p.phone).maybeSingle()
  if ((c as { opted_out?: boolean; is_blocked?: boolean } | null)?.opted_out || (c as { is_blocked?: boolean } | null)?.is_blocked) return 'skipped'
  const inst = await connectedInstance(db, userId, form.instance_id)
  if (!inst) return 'skipped'
  const perPhone = RL.welcomePhone(userId, p.phone)
  const perAccount = RL.welcomeAccount(userId)
  if (!(await hitRateLimit(perPhone.key, perPhone.max, perPhone.windowS))) return 'skipped'
  if (!(await hitRateLimit(perAccount.key, perAccount.max, perAccount.windowS))) return 'skipped'
  const text = welcomeMessage(form.welcome_text, p.name).slice(0, 1000)
  if (!text) return 'skipped'
  try {
    const r = resolveProvider({ instance_type: inst.instance_type, type: inst.type }) === 'wa_web'
      ? await smartSendWAWeb({ userId, instanceId: inst.id, to: p.phone, text, contactId: p.contactId, source: 'automation' })
      : (inst.phone_number_id && inst.access_token)
        ? await smartSend({ userId, instanceId: inst.id, phoneNumberId: inst.phone_number_id, accessToken: inst.access_token, to: p.phone, text, contactId: p.contactId, source: 'automation' })
        : null
    return r && !r.error && !r.blocked ? 'sent' : 'failed'
  } catch (e) {
    console.error('[lead-capture] welcome failed:', (e as Error)?.message)
    return 'failed'
  }
}

/** Public form by public id (active forms of accounts whose plan includes forms). */
export async function loadPublicForm(db: DB, publicId: string): Promise<FormRow | null> {
  const row = check(await db.from('lead_forms').select('*').eq('public_id', publicId).maybeSingle()) as FormRow | null
  if (!row || !row.is_active) return null
  return row
}

/** The submission as the dashboard / API list it. */
export function submissionOut(s: Record<string, unknown>) {
  return {
    id: s.id, form_id: s.form_id, contact_id: s.contact_id, deal_id: s.deal_id, data: s.data || {}, utm: s.utm || {},
    page_url: s.page_url || null, referrer: s.referrer || null, consent: !!s.consent, welcome_status: s.welcome_status, created_at: s.created_at,
    ...(s.contacts !== undefined ? { contact: s.contacts } : {}),
  }
}
