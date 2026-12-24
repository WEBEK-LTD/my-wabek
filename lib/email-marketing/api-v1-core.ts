// Email marketing — public REST API (/api/v1/email-marketing/*): pure request
// parsing and response shaping (no DB, no imports with side effects), so it can
// be unit tested. The handlers and their auth live in ./api-v1.ts.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v)

type Query = Record<string, unknown>
const first = (v: unknown): unknown => (Array.isArray(v) ? v[0] : v)

/** ?page=1.. &limit=1..100 (default 50), like the other v1 list endpoints. */
export function pageParams(q: Query): { page: number; limit: number } {
  const limit = Math.min(100, Math.max(1, parseInt(String(first(q.limit) ?? '50'), 10) || 50))
  const page = Math.min(10000, Math.max(1, parseInt(String(first(q.page) ?? '1'), 10) || 1))
  return { page, limit }
}

export const pagination = (page: number, limit: number, total: number) =>
  ({ page, limit, total, has_more: page * limit < total })

export const CAMPAIGN_STATUSES = ['draft', 'scheduled', 'sending', 'paused_limit', 'sent', 'cancelled', 'failed'] as const

/** ?status= filter of the campaign list (null = all). */
export function campaignStatus(v: unknown): string | null {
  const s = String(first(v) ?? '')
  return (CAMPAIGN_STATUSES as readonly string[]).includes(s) ? s : null
}

/** A list from a JSON array or a comma / newline separated string; trimmed, de-duplicated, capped. */
export function stringList(v: unknown, max: number, maxLen = 100): string[] {
  const raw = Array.isArray(v) ? v : typeof v === 'string' ? v.split(/[,\n]+/) : []
  const out: string[] = []
  for (const x of raw) {
    if (typeof x !== 'string') continue
    const t = x.trim().slice(0, maxLen)
    if (t && !out.includes(t)) out.push(t)
    if (out.length >= max) break
  }
  return out
}

/**
 * Audience spec from query parameters (GET /audience): type, segment_id,
 * tags (comma separated), tag_operator, stages, rfm. The result still goes
 * through core.ts cleanAudience in the handler.
 */
export function audienceFromQuery(q: Query): Record<string, unknown> {
  const type = String(first(q.type) ?? 'all')
  return {
    type,
    segment_id: first(q.segment_id),
    tags: stringList(first(q.tags), 20),
    tag_operator: first(q.tag_operator) === 'all' ? 'all' : 'any',
    stages: stringList(first(q.stages), 10),
    rfm: stringList(first(q.rfm), 10),
  }
}

/** Who an audience call is about: contact_id, else email, else phone (digits). */
export type MemberRef = { contact_id: string } | { email: string } | { phone: string }

export function memberRef(b: Query): MemberRef | null {
  const id = first(b.contact_id)
  if (isUuid(id)) return { contact_id: id }
  const email = first(b.email)
  if (typeof email === 'string' && email.trim()) return { email: email.trim().toLowerCase() }
  const phone = String(first(b.phone) ?? '').replace(/\D/g, '')
  if (phone.length >= 7 && phone.length <= 15) return { phone }
  return null
}

export const SEND_LANGS = ['en', 'ar', 'fr', 'tr'] as const
export type SendLang = (typeof SEND_LANGS)[number]

export interface SingleSendRequest {
  to: string | null
  contact_id: string | null
  name: string | null
  subject: string
  body: string
  language: SendLang | null
}

/**
 * POST /send body: `to` (email) or `contact_id`, `subject` (one line, ≤ 300),
 * `body` (plain text, ≤ 5,000 — the same limits as the journey email step),
 * optional `name` and `language`.
 */
export function parseSingleSend(b: Query): { ok: true; value: SingleSendRequest } | { ok: false; code: 'invalid_target' | 'empty' | 'too_long' } {
  const to = typeof b.to === 'string' && b.to.trim() ? b.to.trim().toLowerCase() : typeof b.email === 'string' && b.email.trim() ? b.email.trim().toLowerCase() : null
  const contactId = isUuid(b.contact_id) ? b.contact_id : null
  if (!to && !contactId) return { ok: false, code: 'invalid_target' }
  const subject = typeof b.subject === 'string' ? b.subject.replace(/[\r\n]+/g, ' ').trim() : ''
  const body = typeof b.body === 'string' ? b.body.trim() : typeof b.text === 'string' ? b.text.trim() : ''
  if (!subject || !body) return { ok: false, code: 'empty' }
  if (subject.length > 300 || body.length > 5000) return { ok: false, code: 'too_long' }
  const name = typeof b.name === 'string' && b.name.trim() ? b.name.trim().slice(0, 200) : null
  const language = (SEND_LANGS as readonly string[]).includes(String(b.language)) ? b.language as SendLang : null
  return { ok: true, value: { to, contact_id: contactId, name, subject, body, language } }
}

/** HTTP status for each refusal of a single send. */
export const SINGLE_SEND_STATUS: Record<string, number> = {
  invalid_target: 400, invalid_email: 400, empty: 400, too_long: 400,
  contact_not_found: 404, no_email: 400, opted_out: 403, suppressed: 403, plan_feature: 403, account_suspended: 403,
  not_configured: 409, limit: 429, provider_error: 502,
}

export interface PublicStats {
  total: number; queued: number; sent: number; delivered: number; failed: number; bounced: number
  complained: number; unsubscribed: number; opened: number; clicked: number
}

/** Campaign counters for the API; `delivered` = sent minus bounced (providers report bounces, not every delivery). */
export function publicStats(s: { total: number; queued: number; sent: number; failed: number; bounced: number; complained: number; unsubscribed: number; opened: number; clicked: number }): PublicStats {
  return {
    total: s.total, queued: s.queued, sent: s.sent, delivered: Math.max(0, s.sent - s.bounced), failed: s.failed,
    bounced: s.bounced, complained: s.complained, unsubscribed: s.unsubscribed, opened: s.opened, clicked: s.clicked,
  }
}

