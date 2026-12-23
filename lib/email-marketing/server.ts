// Email marketing (#108) — server side: settings, audiences, sending runner,
// tracking and provider events. Every query is scoped to the account owner.
// Pure rules live in ./core.ts, ./blocks.ts and ./rfm.ts.
import { createHmac, randomBytes } from 'crypto'
import { supabaseAdmin } from '@/lib/supabase'
import { isAccountSuspended } from '@/lib/account-state'
import { appBaseUrl } from '@/lib/email'
import { getJwtSecret } from '@/lib/security'
import { applySegmentConditions, cleanSegmentConditions, type SegmentCondition } from '@/lib/segments'
import { applyAudienceLimit, idsInAccess, type RecordAccess } from '@/lib/governance/scope'
import { decryptSecret, encryptSecret } from '@/lib/secret-box'
import { translate } from '@/lib/i18n-local'
import { LIFECYCLE_STAGES } from '@/lib/crm/core'
import { getChPlan } from '@/lib/channels/plan'
import { isMissingDbObject } from '@/lib/db-compat'
import { emailErrorCode } from '@/lib/message-logs/reasons'
import {
  normEmail, openConfig, sendEmail, type EmailProviderConfig, type OutgoingEmail, type SendResult,
} from '@/lib/channels/email-transport'
import footerMessages from '@/locales/dashboard/channels/email-footer'
import { cleanBlocks, extractLinks, renderEmail, textEmailBlocks, type Block } from './blocks'
import { computeRfm, countBuckets, RFM_BUCKETS, type RfmBucket } from './rfm'
import {
  audienceComplete, batchSize, listUnsubscribeHeaders, monthStart, nextRetry, remainingThisMonth, signToken, singleSendBlock,
  type AudienceSpec, type ProviderEvent, type SingleSendBlock, type TrackToken,
} from './core'
import { takeTurns, timeShare } from '@/lib/take-turns'
import { textArray } from '@/lib/pg-filter'

export type DB = ReturnType<typeof supabaseAdmin>
export type Lang = 'en' | 'ar' | 'fr' | 'tr'
export const LANGS: Lang[] = ['en', 'ar', 'fr', 'tr']
export { LIFECYCLE_STAGES, RFM_BUCKETS }

// ── Keys & URLs ──────────────────────────────────────────────────────────────

/** HMAC key of the tracking / unsubscribe tokens. */
export function trackKey(): Buffer {
  const explicit = process.env.EMAIL_TRACKING_SECRET
  if (explicit && explicit.length >= 16) return createHmac('sha256', explicit).update('wabek-email-mkt-v1').digest()
  const jwt = getJwtSecret()
  if (!jwt) throw new Error('No signing secret: set EMAIL_TRACKING_SECRET or JWT_SECRET')
  return createHmac('sha256', jwt).update('wabek-email-mkt-v1').digest()
}

export const token = (p: TrackToken) => signToken(p, trackKey())
export const unsubscribePageUrl = (t: string) => `${appBaseUrl()}/email/unsubscribe?t=${encodeURIComponent(t)}`
export const oneClickUrl = (t: string) => `${appBaseUrl()}/api/public/email/u?t=${encodeURIComponent(t)}`
export const openUrl = (t: string) => `${appBaseUrl()}/api/public/email/o?t=${encodeURIComponent(t)}`
export const clickUrl = (t: string) => `${appBaseUrl()}/api/public/email/c?t=${encodeURIComponent(t)}`
export const webhookUrl = (webhookToken: string, provider: 'sendgrid' | 'mailgun' | 'ses') =>
  `${appBaseUrl()}/api/public/email/events/${webhookToken}?provider=${provider}`

// ── Settings ─────────────────────────────────────────────────────────────────

export interface SettingsRow {
  user_id: string
  provider_config: EmailProviderConfig | null
  company_name: string | null
  physical_address: string | null
  brand_color: string
  default_language: Lang
  webhook_token: string
  webhook_signing_key: string | null
  last_test_at: string | null
  last_test_ok: boolean | null
}

export const settingsAad = (ownerId: string) => `email_marketing_settings:${ownerId}`
const signingAad = (ownerId: string) => `email_marketing_settings:${ownerId}:webhook_signing_key`

export async function loadSettings(db: DB, ownerId: string): Promise<SettingsRow | null> {
  const { data, error } = await db.from('email_mkt_settings').select('*').eq('user_id', ownerId).maybeSingle()
  if (error) throw error
  return (data as SettingsRow | null) || null
}

export const sealSigningKey = (ownerId: string, v: string) => encryptSecret(v, signingAad(ownerId))
export const openSigningKey = (row: Pick<SettingsRow, 'user_id' | 'webhook_signing_key'>) => decryptSecret(row.webhook_signing_key, signingAad(row.user_id)) || ''

/** Decrypted provider config, or null when the account has not set one up. */
export function providerOf(row: SettingsRow | null): EmailProviderConfig | null {
  if (!row?.provider_config?.provider || !row.provider_config.from_email) return null
  return openConfig(row.provider_config, settingsAad(row.user_id))
}

/** Compliance: a sender identity and a postal address are required before sending. */
export const readyToSend = (row: SettingsRow | null) =>
  !!(row && providerOf(row) && String(row.company_name || '').trim() && String(row.physical_address || '').trim())

// ── Message building ─────────────────────────────────────────────────────────

export interface CampaignRow {
  id: string; user_id: string; name: string; subject: string; preheader: string | null; from_name: string | null
  language: Lang; blocks: Block[]; audience: AudienceSpec; status: string; scheduled_at: string | null
  started_at: string | null; completed_at: string | null; link_urls: string[]; total: number; last_error: string | null
  created_at: string; updated_at: string
}

export function footerText(lang: Lang, company: string) {
  const l = LANGS.includes(lang) ? lang : 'en'
  return {
    reason: translate(footerMessages, l, 'reason', { company: company || '—' }),
    unsubscribe: translate(footerMessages, l, 'unsubscribe'),
  }
}

/** The email for one recipient (or a test send when `recipient.id` is null). */
export function buildMessage(c: Pick<CampaignRow, 'id' | 'subject' | 'preheader' | 'from_name' | 'language' | 'blocks' | 'link_urls'>,
  s: SettingsRow, recipient: { id: string | null; email: string; name: string | null; singleSendId?: string | null }, opts: { blocks?: Block[] } = {}): OutgoingEmail & { fromName: string | null } {
  // opts.blocks: already-clean blocks (single sends carry an autolink text block, which cleanBlocks drops).
  const blocks = opts.blocks || cleanBlocks(c.blocks)
  const links = c.link_urls?.length ? c.link_urls : extractLinks(blocks)
  // Campaign recipient → { r }; single send (journey step, migration 335) → { s }; test send → untracked.
  const trackRef: { r: string } | { s: string } | null = recipient.id ? { r: recipient.id } : recipient.singleSendId ? { s: recipient.singleSendId } : null
  const unsubToken = token(recipient.id ? { r: recipient.id } : { u: s.user_id, e: recipient.email })
  const { html, text } = renderEmail(blocks, {
    subject: c.subject, preheader: c.preheader, lang: c.language, brandColor: s.brand_color,
    company: s.company_name, address: s.physical_address, footer: footerText(c.language, s.company_name || ''),
    unsubscribeUrl: unsubscribePageUrl(unsubToken),
    linkHref: trackRef ? (url) => { const i = links.indexOf(url); return i >= 0 ? clickUrl(token({ ...trackRef, i })) : url } : undefined,
    openPixelUrl: trackRef ? openUrl(token(trackRef)) : null,
    merge: { name: recipient.name, email: recipient.email },
  })
  const subject = c.subject.replace(/\{\{\s*(first_name|name)\s*(?:\|\s*([^}]{0,40}))?\}\}/g, (_m, k: string, fb?: string) => {
    const n = String(recipient.name || '').trim()
    return (k === 'first_name' ? n.split(/\s+/)[0] : n) || (fb || '').trim()
  })
  return {
    to: recipient.email, toName: recipient.name, subject: subject || c.subject, html, text,
    headers: listUnsubscribeHeaders(oneClickUrl(unsubToken)),
    meta: recipient.id ? { wabek_r: recipient.id, wabek_c: c.id } : recipient.singleSendId ? { wabek_s: recipient.singleSendId } : undefined,
    fromName: c.from_name,
  }
}

export async function sendOne(provider: EmailProviderConfig, mail: OutgoingEmail & { fromName?: string | null }): Promise<SendResult> {
  const cfg = mail.fromName ? { ...provider, from_name: mail.fromName } : provider
  return sendEmail(cfg, mail)
}

// ── Audiences ────────────────────────────────────────────────────────────────

export interface AudienceContact { contact_id: string; email: string; name: string | null }

const PAGE = 1000
const MAX_AUDIENCE = 50000

async function suppressedSet(db: DB, ownerId: string): Promise<Set<string>> {
  const out = new Set<string>()
  for (let from = 0; from < 200000; from += PAGE) {
    const { data, error } = await db.from('email_mkt_suppressions').select('email').eq('user_id', ownerId).range(from, from + PAGE - 1)
    if (error) throw error
    for (const r of data || []) out.add(String(r.email).toLowerCase())
    if (!data || data.length < PAGE) break
  }
  return out
}

/** RFM rows from the account's paid / delivered orders. */
export async function rfmRows(db: DB, ownerId: string) {
  const orders: { contact_id: string | null; total: number; created_at: string }[] = []
  for (let from = 0; from < 100000; from += PAGE) {
    const { data, error } = await db.from('commerce_orders').select('contact_id, total, created_at')
      .eq('user_id', ownerId).not('contact_id', 'is', null)
      .or('payment_status.eq.paid,status.in.(paid,shipped,delivered)')
      .order('created_at', { ascending: true }).range(from, from + PAGE - 1)
    if (error) {
      // Commerce not migrated on this server: no RFM data.
      if (/commerce_orders/.test(error.message || '')) return []
      throw error
    }
    orders.push(...((data || []) as typeof orders))
    if (!data || data.length < PAGE) break
  }
  return computeRfm(orders)
}

export async function rfmSummary(db: DB, ownerId: string, access: RecordAccess): Promise<Record<RfmBucket, number>> {
  const rows = await rfmRows(db, ownerId)
  const seen = new Set(await idsInAccess(access, 'contact', rows.map(r => r.contact_id)))
  return countBuckets(rows.filter(r => seen.has(r.contact_id)))
}

/**
 * Contacts of an audience who may receive marketing email: a valid email,
 * not opted out, not blocked, not suppressed; one row per email address.
 */
export async function resolveAudience(db: DB, ownerId: string, spec: AudienceSpec, opts: { limit?: number } = {}): Promise<AudienceContact[]> {
  if (!audienceComplete(spec)) return []
  const limit = Math.min(opts.limit ?? MAX_AUDIENCE, MAX_AUDIENCE)
  let segment = null as { conditions: SegmentCondition[]; operator: string } | null
  if (spec.type === 'segment') {
    const { data, error } = await db.from('contact_segments').select('conditions, operator').eq('user_id', ownerId).eq('id', spec.segment_id!).maybeSingle()
    if (error) throw error
    if (!data) return []
    const conditions = cleanSegmentConditions(data.conditions)
    if (!conditions) return []
    segment = { conditions, operator: data.operator }
  }
  let rfmIds: string[] | null = null
  if (spec.type === 'rfm') {
    const wanted = new Set(spec.rfm || [])
    rfmIds = (await rfmRows(db, ownerId)).filter(r => wanted.has(r.bucket)).map(r => r.contact_id)
    if (!rfmIds.length) return []
  }
  const suppressed = await suppressedSet(db, ownerId)
  const seen = new Set<string>()
  const out: AudienceContact[] = []

  const base = () => {
    let q = db.from('contacts').select('id, name, email')
      .eq('user_id', ownerId).eq('is_blocked', false).eq('opted_out', false).not('email', 'is', null)
    if (spec.type === 'tags' && spec.tags?.length) q = spec.tag_operator === 'all' ? q.contains('tags', textArray(spec.tags)) : q.overlaps('tags', textArray(spec.tags))
    if (spec.type === 'lifecycle' && spec.stages?.length) q = q.in('lifecycle_stage', spec.stages)
    if (segment) q = applySegmentConditions(q, segment.conditions, segment.operator)
    return applyAudienceLimit(q, spec.limit)
  }
  const take = (rows: { id: string; name: string | null; email: string | null }[]) => {
    for (const r of rows) {
      const email = normEmail(r.email)
      if (!email || suppressed.has(email) || seen.has(email)) continue
      seen.add(email)
      out.push({ contact_id: r.id, email, name: r.name || null })
      if (out.length >= limit) return true
    }
    return false
  }

  if (rfmIds) {
    for (let i = 0; i < rfmIds.length; i += 200) {
      const { data, error } = await base().in('id', rfmIds.slice(i, i + 200))
      if (error) throw error
      if (take((data || []) as never)) break
    }
    return out
  }
  for (let from = 0; from < MAX_AUDIENCE * 2; from += PAGE) {
    const { data, error } = await base().order('created_at', { ascending: true }).range(from, from + PAGE - 1)
    if (error) throw error
    if (take((data || []) as never)) break
    if (!data || data.length < PAGE) break
  }
  return out
}

// ── Monthly cap ──────────────────────────────────────────────────────────────

/** Marketing emails sent this month: campaign recipients + CRM journey email steps (one shared allowance). */
export async function sentThisMonth(db: DB, ownerId: string): Promise<number> {
  const { count, error } = await db.from('email_mkt_recipients').select('id', { count: 'exact', head: true })
    .eq('user_id', ownerId).gte('sent_at', monthStart().toISOString())
  if (error) throw error
  return (count || 0) + await journeyEmailsThisMonth(db, ownerId) + await apiSendsThisMonth(db, ownerId)
}

/** Single sends of the public API this month (migration 332; not migrated → 0). */
async function apiSendsThisMonth(db: DB, ownerId: string): Promise<number> {
  // Journey rows (source 'journey' / 'other') are counted through journey_events.
  const { count, error } = await db.from('email_mkt_single_sends').select('id', { count: 'exact', head: true })
    .eq('user_id', ownerId).eq('source', 'api').gte('sent_at', monthStart().toISOString())
  if (error) {
    if (isMissingDbObject(error)) return 0
    throw error
  }
  return count || 0
}

/** Journey email steps sent this month (journey_events 'send' rows of the email channel; journeys not migrated → 0). */
async function journeyEmailsThisMonth(db: DB, ownerId: string): Promise<number> {
  const { count, error } = await db.from('journey_events').select('id', { count: 'exact', head: true })
    .eq('user_id', ownerId).eq('kind', 'send').eq('detail->>channel', 'email').gte('created_at', monthStart().toISOString())
  if (error) {
    if (isMissingDbObject(error)) return 0
    throw error
  }
  return count || 0
}

// ── One email outside a campaign (CRM journeys) ──────────────────────────────

export type SingleSendOutcome =
  | { ok: true; providerMessageId: string | null }
  | { ok: false; code: SingleSendBlock | 'provider_error'; error?: string }

/**
 * One marketing email to one address, outside a campaign (the CRM journey
 * email step). Same path as a campaign recipient: plan allow_email_marketing,
 * compliance settings, suppression list, the monthly max_email_sends_month
 * allowance (shared with campaigns, see sentThisMonth), the account's
 * provider, branded layout with the footer, unsubscribe link and one-click
 * List-Unsubscribe headers. Not open / click tracked: tracking is per
 * campaign recipient row. The caller records the send (journey_events), which
 * is what counts it toward the allowance.
 */
export interface SingleSendTrack {
  journeyId: string | null
  journeyVersion: number | null
  nodeId: string | null
  enrolmentId: string | null
  contactId: string | null
}

export async function sendMarketingEmail(db: DB, p: {
  ownerId: string; email: string; name: string | null; subject: string; body: string; language?: Lang | null
  /** Open / click tracking of this send (migration 335). Left out → not tracked. */
  track?: SingleSendTrack | null
}): Promise<SingleSendOutcome> {
  const plan = await getChPlan(p.ownerId)
  const s = plan.features.allow_email_marketing ? await loadSettings(db, p.ownerId) : null
  const email = normEmail(p.email)
  const base = { planAllows: plan.features.allow_email_marketing, ready: readyToSend(s), email, subject: p.subject, body: p.body, suppressed: false, limit: plan.limits.max_email_sends_month, usedThisMonth: 0 }
  // Journey sends (track) log their refusals here; API sends are logged by the API route.
  const refuse = async (code: SingleSendBlock): Promise<SingleSendOutcome> => {
    if (p.track) await recordSingleSendFailure(db, { ownerId: p.ownerId, source: p.track.journeyId ? 'journey' : 'other', email: email || p.email, subject: p.subject, contactId: p.track.contactId, track: p.track, code })
    return { ok: false, code }
  }
  if (await isAccountSuspended(p.ownerId)) return refuse('account_suspended')
  const early = singleSendBlock({ ...base, limit: -1 })
  if (early) return refuse(early)
  const { data: sup, error: supErr } = await db.from('email_mkt_suppressions').select('id').eq('user_id', p.ownerId).eq('email', email!).limit(1)
  if (supErr) throw supErr
  const block = singleSendBlock({ ...base, suppressed: !!sup?.length, usedThisMonth: await sentThisMonth(db, p.ownerId) })
  if (block) return refuse(block)
  const lang = p.language && LANGS.includes(p.language) ? p.language : s!.default_language
  const subject = p.subject.slice(0, 300)
  // Tracked: bare URLs in the body become tracked links; the row holds the frozen link list.
  const blocks = textEmailBlocks(p.body, { autolink: !!p.track })
  const links = extractLinks(blocks)
  const singleSendId = p.track ? await createSingleSend(db, p.ownerId, email!, subject, links, p.track) : null
  const mail = buildMessage(
    { id: 'journey', subject, preheader: null, from_name: null, language: lang, blocks: [], link_urls: links },
    s!, { id: null, email: email!, name: p.name, singleSendId }, { blocks },
  )
  const r = await sendOne(providerOf(s)!, mail)
  if (singleSendId) {
    const now = new Date().toISOString()
    const patch: Record<string, unknown> = r.ok
      ? { status: 'sent', sent_at: now, provider_message_id: r.providerMessageId, updated_at: now }
      : { status: 'failed', error: String(r.error || 'provider_error').slice(0, 500), error_code: emailErrorCode(r.error), updated_at: now }
    const { error } = await db.from('email_mkt_single_sends').update(patch).eq('id', singleSendId)
    if (error && isMissingDbObject(error) && 'error_code' in patch) {
      delete patch.error_code // before migration 388
      await db.from('email_mkt_single_sends').update(patch).eq('id', singleSendId)
    }
  } else if (!r.ok && p.track) {
    await recordSingleSendFailure(db, { ownerId: p.ownerId, source: p.track.journeyId ? 'journey' : 'other', email, subject, contactId: p.track.contactId, track: p.track, code: r.error || 'send_failed', error: r.error })
  }
  return r.ok ? { ok: true, providerMessageId: r.providerMessageId } : { ok: false, code: 'provider_error', error: r.error }
}

/**
 * Message logs (migration 388): a single send (API or journey step) that did
 * not go out — refused before the provider (plan, settings, suppression,
 * monthly allowance, bad address …) or rejected by it. One failed row in
 * email_mkt_single_sends with a short reason code. Never throws.
 */
export async function recordSingleSendFailure(db: DB, p: {
  ownerId: string; source: 'api' | 'journey' | 'other'; email: string | null; subject?: string | null
  contactId?: string | null; apiKeyId?: string | null; track?: SingleSendTrack | null; code: string; error?: string | null
}): Promise<void> {
  try {
    const { error } = await db.from('email_mkt_single_sends').insert({
      user_id: p.ownerId, source: p.source, api_key_id: p.apiKeyId || null,
      journey_id: p.track?.journeyId || null, journey_version: p.track?.journeyVersion ?? null,
      node_id: p.track?.nodeId ? p.track.nodeId.slice(0, 100) : null, enrolment_id: p.track?.enrolmentId || null,
      contact_id: p.contactId || null, email: String(p.email || '').trim().slice(0, 320),
      subject: p.subject ? p.subject.slice(0, 300) : null,
      status: 'failed', error_code: emailErrorCode(p.code), error: p.error ? String(p.error).slice(0, 500) : null,
    })
    if (error && !isMissingDbObject(error)) console.warn('[email-marketing] failure row:', error.message)
  } catch (e) {
    console.warn('[email-marketing] failure row:', (e as Error)?.message)
  }
}

/** The tracking row of a single send; null when migration 335 is not applied (the email still goes out, untracked). */
async function createSingleSend(db: DB, ownerId: string, email: string, subject: string, links: string[], t: SingleSendTrack): Promise<string | null> {
  const { data, error } = await db.from('email_mkt_single_sends').insert({
    user_id: ownerId, source: t.journeyId ? 'journey' : 'other', journey_id: t.journeyId, journey_version: t.journeyVersion,
    node_id: t.nodeId ? t.nodeId.slice(0, 100) : null, enrolment_id: t.enrolmentId, contact_id: t.contactId,
    email, subject, link_urls: links, status: 'sending',
  }).select('id').single()
  if (error) {
    if (!isMissingDbObject(error)) console.warn('[email-marketing] single send row:', error.message)
    return null
  }
  return (data as { id: string }).id
}

/** Sent / opened / clicked per journey step (node id) of one journey version. Not migrated → {}. */
export async function journeyEmailStepStats(db: DB, ownerId: string, journeyId: string, version: number): Promise<Record<string, { sent: number; opened: number; clicked: number }>> {
  const { data, error } = await db.rpc('email_mkt_journey_step_stats', { p_owner: ownerId, p_journey: journeyId, p_version: version })
  if (error) {
    if (!isMissingDbObject(error)) console.warn('[email-marketing] journey step stats:', error.message)
    return {}
  }
  const out: Record<string, { sent: number; opened: number; clicked: number }> = {}
  for (const r of (data || []) as Record<string, unknown>[]) {
    out[String(r.node_id)] = { sent: Number(r.sent) || 0, opened: Number(r.opened) || 0, clicked: Number(r.clicked) || 0 }
  }
  return out
}

// ── Stats ────────────────────────────────────────────────────────────────────

export interface CampaignStats { total: number; queued: number; sent: number; failed: number; bounced: number; complained: number; unsubscribed: number; opened: number; clicked: number }
export const EMPTY_STATS: CampaignStats = { total: 0, queued: 0, sent: 0, failed: 0, bounced: 0, complained: 0, unsubscribed: 0, opened: 0, clicked: 0 }

export async function campaignStats(db: DB, ownerId: string, ids: string[] | null): Promise<Map<string, CampaignStats>> {
  const { data, error } = await db.rpc('email_mkt_campaign_stats', { p_owner: ownerId, p_campaigns: ids })
  if (error) throw error
  const out = new Map<string, CampaignStats>()
  for (const r of (data || []) as Record<string, unknown>[]) {
    out.set(String(r.campaign_id), {
      total: Number(r.total) || 0, queued: Number(r.queued) || 0, sent: Number(r.sent) || 0, failed: Number(r.failed) || 0,
      bounced: Number(r.bounced) || 0, complained: Number(r.complained) || 0, unsubscribed: Number(r.unsubscribed) || 0,
      opened: Number(r.opened) || 0, clicked: Number(r.clicked) || 0,
    })
  }
  return out
}

// ── Suppression ──────────────────────────────────────────────────────────────

export type SuppressionReason = 'unsubscribed' | 'bounced' | 'complained' | 'manual'

export async function suppress(db: DB, ownerId: string, email: string, reason: SuppressionReason, campaignId: string | null = null, note: string | null = null) {
  const e = normEmail(email)
  if (!e) return
  // An existing reason is kept (a manual entry stays manual; first cause wins).
  await db.from('email_mkt_suppressions').upsert(
    { user_id: ownerId, email: e, reason, campaign_id: campaignId, note },
    { onConflict: 'user_id,email', ignoreDuplicates: true },
  )
}

// ── Tracking ─────────────────────────────────────────────────────────────────

interface RecipientRow { id: string; user_id: string; campaign_id: string; email: string; status: string; opened_at: string | null; clicked_at: string | null; open_count: number; click_count: number; unsubscribed_at: string | null }

async function recipientById(db: DB, id: string): Promise<RecipientRow | null> {
  const { data } = await db.from('email_mkt_recipients')
    .select('id, user_id, campaign_id, email, status, opened_at, clicked_at, open_count, click_count, unsubscribed_at').eq('id', id).maybeSingle()
  return (data as RecipientRow | null) || null
}

async function logEvent(db: DB, row: { user_id: string; campaign_id: string | null; recipient_id: string | null; single_send_id?: string | null; type: string; provider?: string | null; url?: string | null; detail?: string | null }) {
  await db.from('email_mkt_events').insert({ ...row, provider: row.provider || null, url: row.url ? row.url.slice(0, 2000) : null, detail: row.detail ? row.detail.slice(0, 500) : null })
}

export async function recordOpen(recipientId: string): Promise<void> {
  const db = supabaseAdmin()
  const r = await recipientById(db, recipientId)
  if (!r) return
  const now = new Date().toISOString()
  await db.from('email_mkt_recipients').update({ opened_at: r.opened_at || now, open_count: (r.open_count || 0) + 1, updated_at: now }).eq('id', r.id)
  if (!r.opened_at) await logEvent(db, { user_id: r.user_id, campaign_id: r.campaign_id, recipient_id: r.id, type: 'open' })
}

/** Click: returns the redirect target (the campaign's own link #i), or null. */
export async function recordClick(recipientId: string, index: number | undefined): Promise<string | null> {
  const db = supabaseAdmin()
  const r = await recipientById(db, recipientId)
  if (!r) return null
  const { data: c } = await db.from('email_mkt_campaigns').select('link_urls').eq('id', r.campaign_id).eq('user_id', r.user_id).maybeSingle()
  const { clickTarget } = await import('./core')
  const target = clickTarget((c?.link_urls as string[] | null) || [], index)
  if (!target) return null
  const now = new Date().toISOString()
  // A click proves the open too (images are often blocked).
  await db.from('email_mkt_recipients').update({
    clicked_at: r.clicked_at || now, click_count: (r.click_count || 0) + 1, opened_at: r.opened_at || now, updated_at: now,
  }).eq('id', r.id)
  await logEvent(db, { user_id: r.user_id, campaign_id: r.campaign_id, recipient_id: r.id, type: 'click', url: target })
  return target
}

// Single sends (migration 335): same open / click semantics as campaign recipients.
interface SingleSendRow { id: string; user_id: string; link_urls: string[] | null; opened_at: string | null; clicked_at: string | null; open_count: number; click_count: number }

async function singleSendById(db: DB, id: string): Promise<SingleSendRow | null> {
  const { data, error } = await db.from('email_mkt_single_sends')
    .select('id, user_id, link_urls, opened_at, clicked_at, open_count, click_count').eq('id', id).maybeSingle()
  if (error) return null
  return (data as SingleSendRow | null) || null
}

export async function recordSingleOpen(id: string): Promise<void> {
  const db = supabaseAdmin()
  const r = await singleSendById(db, id)
  if (!r) return
  const now = new Date().toISOString()
  await db.from('email_mkt_single_sends').update({ opened_at: r.opened_at || now, open_count: (r.open_count || 0) + 1, updated_at: now }).eq('id', r.id)
  if (!r.opened_at) await logEvent(db, { user_id: r.user_id, campaign_id: null, recipient_id: null, single_send_id: r.id, type: 'open' })
}

/** Click on a single send: the redirect target (the row's own link #i), or null. */
export async function recordSingleClick(id: string, index: number | undefined): Promise<string | null> {
  const db = supabaseAdmin()
  const r = await singleSendById(db, id)
  if (!r) return null
  const { clickTarget } = await import('./core')
  const target = clickTarget(Array.isArray(r.link_urls) ? r.link_urls : [], index)
  if (!target) return null
  const now = new Date().toISOString()
  await db.from('email_mkt_single_sends').update({
    clicked_at: r.clicked_at || now, click_count: (r.click_count || 0) + 1, opened_at: r.opened_at || now, updated_at: now,
  }).eq('id', r.id)
  await logEvent(db, { user_id: r.user_id, campaign_id: null, recipient_id: null, single_send_id: r.id, type: 'click', url: target })
  return target
}

/** Unsubscribe from a token. Returns the owner + email (for the confirmation page). */
export async function unsubscribe(t: TrackToken): Promise<{ ownerId: string; email: string } | null> {
  const db = supabaseAdmin()
  if (t.r) {
    const r = await recipientById(db, t.r)
    if (!r) return null
    const now = new Date().toISOString()
    if (!r.unsubscribed_at) {
      await db.from('email_mkt_recipients').update({ unsubscribed_at: now, status: r.status === 'sent' ? 'unsubscribed' : r.status, updated_at: now }).eq('id', r.id)
      await logEvent(db, { user_id: r.user_id, campaign_id: r.campaign_id, recipient_id: r.id, type: 'unsubscribe' })
    }
    await suppress(db, r.user_id, r.email, 'unsubscribed', r.campaign_id)
    return { ownerId: r.user_id, email: r.email }
  }
  if (t.u && t.e) {
    const email = normEmail(t.e)
    if (!email) return null
    await suppress(db, t.u, email, 'unsubscribed')
    await markSingleSend(db, t.u, { email }, { unsubscribed: true })
    return { ownerId: t.u, email }
  }
  return null
}

/** What the unsubscribe page shows: the brand and the masked address. */
export async function unsubscribeInfo(t: TrackToken): Promise<{ ownerId: string; email: string; suppressed: boolean } | null> {
  const db = supabaseAdmin()
  let ownerId: string | null = null, email: string | null = null
  if (t.r) {
    const r = await recipientById(db, t.r)
    if (r) { ownerId = r.user_id; email = r.email }
  } else if (t.u && t.e) { ownerId = t.u; email = normEmail(t.e) }
  if (!ownerId || !email) return null
  const { data } = await db.from('email_mkt_suppressions').select('id').eq('user_id', ownerId).eq('email', email).maybeSingle()
  return { ownerId, email, suppressed: !!data }
}

export function maskEmail(email: string): string {
  const [local, domain] = email.split('@')
  if (!domain) return email
  const keep = local.length <= 2 ? local.slice(0, 1) : local.slice(0, 2)
  return `${keep}${'•'.repeat(Math.max(2, Math.min(6, local.length - keep.length)))}@${domain}`
}

/** Re-subscribe from the unsubscribe page (only an 'unsubscribed' suppression is lifted). */
export async function resubscribe(t: TrackToken): Promise<boolean> {
  const info = await unsubscribeInfo(t)
  if (!info) return false
  await supabaseAdmin().from('email_mkt_suppressions').delete().eq('user_id', info.ownerId).eq('email', info.email).eq('reason', 'unsubscribed')
  return true
}

// ── Provider events ──────────────────────────────────────────────────────────

export async function applyProviderEvent(ownerId: string, provider: string, ev: ProviderEvent): Promise<void> {
  const db = supabaseAdmin()
  let r: RecipientRow | null = null
  if (ev.recipientId) {
    const found = await recipientById(db, ev.recipientId)
    if (found && found.user_id === ownerId && found.email === ev.email) r = found
  }
  if (!r && ev.providerMessageId) {
    const { data } = await db.from('email_mkt_recipients')
      .select('id, user_id, campaign_id, email, status, opened_at, clicked_at, open_count, click_count, unsubscribed_at')
      .eq('user_id', ownerId).eq('provider_message_id', ev.providerMessageId).eq('email', ev.email).maybeSingle()
    r = (data as RecipientRow | null) || null
  }
  const now = new Date().toISOString()
  const type = ev.kind === 'bounce' ? 'bounce' : ev.kind === 'complaint' ? 'complaint' : ev.kind === 'unsubscribe' ? 'unsubscribe' : ev.kind
  if (r) {
    const patch: Record<string, unknown> = { updated_at: now }
    if (ev.kind === 'bounce' && ev.permanent) { patch.status = 'bounced'; patch.bounced_at = now; patch.error = ev.detail; patch.error_code = 'hard_bounce' }
    // Temporary bounce: the provider keeps retrying; the log shows why it has not arrived yet.
    if (ev.kind === 'bounce' && !ev.permanent && r.status === 'sent') { patch.error = ev.detail; patch.error_code = 'soft_bounce' }
    if (ev.kind === 'complaint') { patch.status = 'complained'; patch.complained_at = now; patch.error_code = 'complained' }
    if (ev.kind === 'unsubscribe') { patch.unsubscribed_at = r.unsubscribed_at || now; if (r.status === 'sent') patch.status = 'unsubscribed' }
    if (ev.kind === 'delivered') patch.delivered_at = now
    if (Object.keys(patch).length > 1) {
      const { error } = await db.from('email_mkt_recipients').update(patch).eq('id', r.id)
      // Before migration 388 (no delivered_at / complained_at / error_code): keep the 251 fields.
      if (error && isMissingDbObject(error)) {
        delete patch.delivered_at; delete patch.complained_at; delete patch.error_code
        if (Object.keys(patch).length > 1) await db.from('email_mkt_recipients').update(patch).eq('id', r.id)
      }
    }
  } else {
    // Not a campaign recipient: a single send (public API / journey step)?
    await markSingleSend(db, ownerId, { id: ev.singleSendId || null, providerMessageId: ev.providerMessageId, email: ev.email }, {
      delivered: ev.kind === 'delivered', complained: ev.kind === 'complaint', unsubscribed: ev.kind === 'unsubscribe',
      bounce: ev.kind === 'bounce' ? { permanent: ev.permanent, detail: ev.detail } : null,
    })
  }
  if (ev.kind !== 'delivered') {
    await logEvent(db, { user_id: ownerId, campaign_id: r?.campaign_id || null, recipient_id: r?.id || null, type, provider, detail: ev.detail })
  }
  if ((ev.kind === 'bounce' && ev.permanent) || ev.kind === 'complaint' || ev.kind === 'unsubscribe') {
    await suppress(db, ownerId, ev.email, ev.kind === 'bounce' ? 'bounced' : ev.kind === 'complaint' ? 'complained' : 'unsubscribed', r?.campaign_id || null, ev.detail)
  }
}

/**
 * Applies a provider event / unsubscribe to a single send (migration 388
 * columns). Matched by id (echoed back by the provider), else by provider
 * message id + address, else (unsubscribe link) the latest send to the address.
 * Never throws; a missing column (388 not applied) is ignored.
 */
async function markSingleSend(db: DB, ownerId: string, ref: { id?: string | null; providerMessageId?: string | null; email: string },
  what: { delivered?: boolean; complained?: boolean; unsubscribed?: boolean; bounce?: { permanent: boolean; detail: string | null } | null }): Promise<void> {
  try {
    let q = db.from('email_mkt_single_sends').select('id, status, bounced_at, unsubscribed_at, delivered_at').eq('user_id', ownerId).eq('email', ref.email)
    if (ref.id) q = q.eq('id', ref.id)
    else if (ref.providerMessageId) q = q.eq('provider_message_id', ref.providerMessageId)
    else q = q.eq('status', 'sent').gte('sent_at', new Date(Date.now() - 90 * 86400_000).toISOString())
    const { data, error } = await q.order('created_at', { ascending: false }).limit(1)
    if (error || !data?.length) return
    const row = data[0] as { id: string; status: string; bounced_at: string | null; unsubscribed_at: string | null; delivered_at: string | null }
    const now = new Date().toISOString()
    const patch: Record<string, unknown> = { updated_at: now }
    if (what.delivered && !row.delivered_at) patch.delivered_at = now
    if (what.complained) { patch.complained_at = now; patch.error_code = 'complained' }
    if (what.unsubscribed && !row.unsubscribed_at) patch.unsubscribed_at = now
    if (what.bounce?.permanent) { patch.bounced_at = now; patch.error_code = 'hard_bounce'; patch.error = what.bounce.detail }
    else if (what.bounce && !row.bounced_at) { patch.error_code = 'soft_bounce'; patch.error = what.bounce.detail }
    if (Object.keys(patch).length > 1) await db.from('email_mkt_single_sends').update(patch).eq('id', row.id)
  } catch (e) {
    console.warn('[email-marketing] single send event:', (e as Error)?.message)
  }
}

// ── Runner (cron, every 5 minutes) ───────────────────────────────────────────

const PER_RUN = 150          // emails per campaign per run
const PER_CLAIM = 25         // … taken from the queue in steps
const TIME_BUDGET_MS = 22000 // stay well inside the function timeout

/** Recipient update that still works before migration 388 (drops error_code then). */
async function updateRecipient(db: DB, id: string, patch: Record<string, unknown>) {
  const { error } = await db.from('email_mkt_recipients').update(patch).eq('id', id)
  if (error && isMissingDbObject(error) && 'error_code' in patch) {
    const rest = { ...patch }
    delete rest.error_code
    await db.from('email_mkt_recipients').update(rest).eq('id', id)
  }
}

async function failCampaign(db: DB, id: string, error: string) {
  await db.from('email_mkt_campaigns').update({ status: 'failed', last_error: error, completed_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('id', id)
}

/** Freeze the audience of a campaign that is starting. */
export async function enqueueRecipients(db: DB, c: CampaignRow): Promise<number> {
  const people = await resolveAudience(db, c.user_id, c.audience)
  for (let i = 0; i < people.length; i += 500) {
    const rows = people.slice(i, i + 500).map(p => ({ user_id: c.user_id, campaign_id: c.id, contact_id: p.contact_id, email: p.email, name: p.name }))
    const { error } = await db.from('email_mkt_recipients').upsert(rows, { onConflict: 'campaign_id,email', ignoreDuplicates: true })
    if (error) throw error
  }
  return people.length
}

export async function runEmailMarketing(): Promise<{ started: number; sent: number; failed: number; completed: number; paused: number }> {
  const db = supabaseAdmin()
  const t0 = Date.now()
  const out = { started: 0, sent: 0, failed: 0, completed: 0, paused: 0 }
  const nowIso = () => new Date().toISOString()

  // 1. Due scheduled campaigns → sending (the claim is atomic on status).
  const { data: due, error: dueErr } = await db.from('email_mkt_campaigns').select('*')
    .eq('status', 'scheduled').lte('scheduled_at', nowIso()).order('scheduled_at').limit(20)
  if (dueErr) throw dueErr
  for (const c of (due || []) as CampaignRow[]) {
    const { data: claimed } = await db.from('email_mkt_campaigns')
      .update({ status: 'sending', started_at: nowIso(), updated_at: nowIso(), link_urls: extractLinks(cleanBlocks(c.blocks)) })
      .eq('id', c.id).eq('status', 'scheduled').select('*').maybeSingle()
    if (!claimed) continue
    try {
      const plan = await getChPlan(c.user_id)
      if (await isAccountSuspended(c.user_id)) { await failCampaign(db, c.id, 'account_suspended'); continue }
      if (!plan.features.allow_email_marketing) { await failCampaign(db, c.id, 'plan_feature'); continue }
      const s = await loadSettings(db, c.user_id)
      if (!readyToSend(s)) { await failCampaign(db, c.id, 'not_configured'); continue }
      const total = await enqueueRecipients(db, claimed as CampaignRow)
      await db.from('email_mkt_campaigns').update({ total, updated_at: nowIso() }).eq('id', c.id)
      out.started++
    } catch (e) {
      console.error('[email-marketing] start failed:', (e as Error)?.message)
      await failCampaign(db, c.id, 'start_failed')
    }
  }

  // 2. Send batches of campaigns that are sending (or paused by the monthly cap).
  const remainingBy = new Map<string, number>()
  // The one left alone the longest goes first, accounts take turns, and each campaign
  // gets a share of the time. Those waiting for next month's allowance queue apart.
  const waiting = (status: string, limit: number) => db.from('email_mkt_campaigns').select('*').eq('status', status)
    .order('last_run_at', { ascending: true, nullsFirst: true }).order('started_at').limit(limit)
  const [sending, paused] = await Promise.all([waiting('sending', 60), waiting('paused_limit', 20)])
  if (sending.error) throw sending.error
  if (paused.error) throw paused.error
  const first = takeTurns((sending.data || []) as CampaignRow[], c => c.user_id)
  const active = [...first, ...((paused.data || []) as CampaignRow[])]
  const PAUSED_MS = active.length > first.length ? 3000 : 0 // kept for looking at the paused ones
  for (const [i, c] of Array.from(active.entries())) {
    const left = TIME_BUDGET_MS - (Date.now() - t0) - (i < first.length ? PAUSED_MS : 0)
    if (left <= 0) break
    const until = Date.now() + timeShare(left, first.length - i)
    try {
      await db.from('email_mkt_campaigns').update({ last_run_at: nowIso() }).eq('id', c.id)
      const plan = await getChPlan(c.user_id)
      if (await isAccountSuspended(c.user_id)) { await failCampaign(db, c.id, 'account_suspended'); continue }
      if (!plan.features.allow_email_marketing) { await failCampaign(db, c.id, 'plan_feature'); continue }
      const s = await loadSettings(db, c.user_id)
      const provider = providerOf(s)
      if (!s || !provider) { await failCampaign(db, c.id, 'not_configured'); continue }
      // One allowance per account for the whole run (several campaigns may share it).
      if (!remainingBy.has(c.user_id)) remainingBy.set(c.user_id, remainingThisMonth(plan.limits.max_email_sends_month, await sentThisMonth(db, c.user_id)))
      const remaining = remainingBy.get(c.user_id)!
      const n = batchSize(remaining, PER_RUN)
      if (n === 0) {
        if (c.status !== 'paused_limit') { await db.from('email_mkt_campaigns').update({ status: 'paused_limit', updated_at: nowIso() }).eq('id', c.id).eq('status', 'sending'); out.paused++ }
        continue
      }
      if (c.status === 'paused_limit') {
        // Cancelled or deleted in between: leave it.
        const { data: on } = await db.from('email_mkt_campaigns').update({ status: 'sending', updated_at: nowIso() }).eq('id', c.id).eq('status', 'paused_limit').select('id')
        if (!on?.length) continue
      }

      for (let taken = 0; taken < n && Date.now() < until;) {
        const step = Math.min(PER_CLAIM, n - taken)
        const { data: batch, error: bErr } = await db.rpc('email_mkt_claim_batch', { p_campaign: c.id, p_limit: step })
        if (bErr) throw bErr
        const rows = (batch || []) as { id: string; email: string; name: string | null; attempts: number }[]
        if (!rows.length) break
        taken += rows.length
        // Suppressed after the audience was frozen (unsubscribed from another campaign …)
        const { data: sup } = await db.from('email_mkt_suppressions').select('email').eq('user_id', c.user_id).in('email', rows.map(r => r.email))
        const blocked = new Set((sup || []).map(x => String(x.email)))
        for (const r of rows) {
          if (blocked.has(r.email)) {
            await updateRecipient(db, r.id, { status: 'skipped', error: 'suppressed', error_code: 'suppressed', updated_at: nowIso() })
            continue
          }
          if (Date.now() > until) {
            // Out of time: give the row back untouched for the next run.
            await db.from('email_mkt_recipients').update({ status: 'queued', attempts: Math.max(0, r.attempts - 1), updated_at: nowIso() }).eq('id', r.id)
            continue
          }
          const res = await sendOne(provider, buildMessage(c, s, { id: r.id, email: r.email, name: r.name }))
          if (res.ok) {
            await updateRecipient(db, r.id, { status: 'sent', sent_at: nowIso(), provider_message_id: res.providerMessageId, error: null, error_code: null, updated_at: nowIso() })
            out.sent++
            remainingBy.set(c.user_id, (remainingBy.get(c.user_id) ?? Infinity) - 1)
          } else {
            const retryAt = res.permanent ? null : nextRetry(r.attempts)
            const error_code = emailErrorCode(res.error)
            await updateRecipient(db, r.id, retryAt
              ? { status: 'queued', next_attempt_at: retryAt.toISOString(), error: res.error, error_code, updated_at: nowIso() }
              : { status: 'failed', error: res.error, error_code, updated_at: nowIso() })
            if (!retryAt) out.failed++
          }
        }
      }

      // Done when nothing is waiting any more.
      const { count } = await db.from('email_mkt_recipients').select('id', { count: 'exact', head: true })
        .eq('campaign_id', c.id).in('status', ['queued', 'sending'])
      if (!count) {
        await db.from('email_mkt_campaigns').update({ status: 'sent', completed_at: nowIso(), updated_at: nowIso() }).eq('id', c.id).in('status', ['sending', 'paused_limit'])
        out.completed++
      }
    } catch (e) {
      console.error('[email-marketing] batch failed:', (e as Error)?.message)
    }
  }
  return out
}

export const newWebhookToken = () => randomBytes(24).toString('hex')
