// Google review requests (roadmap #36) — database side.
//
// A request is scheduled (after a purchase, a closed conversation, or by hand)
// and sent by the runner at `send_at` with a link to /rv/<token>. The page
// asks for a 1–5 rating: at or above the threshold the customer is sent to the
// account's Google review link (clicked); below it they write private
// feedback first (the "unhappy customer" filter) — they can still continue to
// Google afterwards, the filter never hides the public link.
import { supabaseAdmin } from '@/lib/supabase'
import { digits, randomCode } from './core/loyalty-core'
import { firstName, renderTemplate } from './core/text'
import { textFor } from './messages'
import { publicBaseUrl, sendGrowthMessage, findContact, type GrowthSendResult } from './send'
import { phoneVariants } from '@/lib/wa-smart-send'
import { companyName, customerLang, type GrowthSettings } from './settings'
import { isFinalFailure } from '@/lib/message-logs/reasons'

const db = () => supabaseAdmin()

export interface ReviewRequestRow { id: string; user_id: string; token: string; phone: string; name: string | null; contact_id: string | null; language: string; sent_at?: string | null }

export type ReviewTrigger = 'manual' | 'purchase' | 'conversation_closed' | 'api'

export const reviewLink = (token: string) => `${publicBaseUrl()}/rv/${token}`

/** Send `phones` a request by hand: all stored first, the runner sends what the page's own request has no time for. */
export const MAX_ASK = 1000
/** Same number again within this time is a repeated click, also without a cooldown. */
const REPEAT_MS = 10 * 60_000
/** A number that is offline for a moment: again every 15 minutes, for two days. */
const RETRY_EVERY = 15 * 60_000
const RETRY_FOR = 48 * 3_600_000

/**
 * Schedule a request. Skipped (reason) when the feature is off, the Google
 * link is missing, or the customer was asked within the cooldown.
 */
export async function scheduleReviewRequest(p: {
  userId: string; settings: GrowthSettings; phone: string; name?: string | null; contactId?: string | null
  trigger: ReviewTrigger; orderRef?: string | null; delayHours?: number; force?: boolean
}): Promise<{ ok: true; id: string } | { ok: false; reason: 'disabled' | 'no_link' | 'cooldown' | 'invalid_phone' | 'failed' }> {
  const s = p.settings.reviews
  if (!s.enabled && !p.force) return { ok: false, reason: 'disabled' }
  if (!s.google_review_url) return { ok: false, reason: 'no_link' }
  const phone = digits(p.phone)
  if (phone.length < 7) return { ok: false, reason: 'invalid_phone' }
  if (s.cooldown_days > 0 && !p.force) {
    const since = new Date(Date.now() - s.cooldown_days * 86_400_000).toISOString()
    const { count } = await db().from('review_requests').select('id', { count: 'exact', head: true })
      .eq('user_id', p.userId).eq('phone', phone).neq('status', 'failed').neq('status', 'skipped').gte('created_at', since)
    if ((count || 0) > 0) return { ok: false, reason: 'cooldown' }
  }
  const contact = p.contactId ? { id: p.contactId, name: p.name || null, variables: null } : await findContact(p.userId, phone)
  const delay = p.delayHours ?? s.delay_hours
  const { data, error } = await db().from('review_requests').insert({
    user_id: p.userId, token: randomCode(10), phone, name: p.name || contact?.name || null, contact_id: contact?.id || null,
    trigger: p.trigger, order_ref: p.orderRef || null, language: customerLang(p.settings, contact?.variables),
    status: 'scheduled', send_at: new Date(Date.now() + Math.max(0, delay) * 3_600_000).toISOString(),
  }).select('id').single()
  if (error) { console.error('[growth/reviews] schedule failed:', error.message); return { ok: false, reason: 'failed' } }
  return { ok: true, id: data.id }
}

/**
 * Requests asked for by hand (any number of customers): stored as scheduled in
 * one go. Left out: numbers asked within the cooldown, invalid and repeated ones.
 */
export async function scheduleManualRequests(p: { userId: string; settings: GrowthSettings; targets: { phone: string; name: string | null; contactId: string | null }[] }): Promise<{ rows: ReviewRequestRow[]; invalid: number; recent: number }> {
  const s = p.settings.reviews
  const byPhone = new Map<string, { phone: string; name: string | null; contactId: string | null }>()
  let invalid = 0
  for (const t of p.targets) {
    const phone = digits(t.phone)
    if (phone.length < 7) { invalid++; continue }
    if (!byPhone.has(phone)) byPhone.set(phone, { ...t, phone })
  }
  const phones = Array.from(byPhone.keys())
  const since = new Date(Date.now() - Math.max(REPEAT_MS, s.cooldown_days * 86_400_000)).toISOString()
  let recent = 0
  const known = new Map<string, { id: string; name: string | null; variables: Record<string, unknown> | null }>()
  for (let i = 0; i < phones.length; i += 100) {
    const part = phones.slice(i, i + 100)
    const [asked, contacts] = await Promise.all([
      db().from('review_requests').select('phone').eq('user_id', p.userId).in('phone', part).not('status', 'in', '(failed,skipped)').gte('created_at', since).limit(1000),
      db().from('contacts').select('id, name, phone, variables').eq('user_id', p.userId).in('phone', part.flatMap(phoneVariants)).limit(1000),
    ])
    if (asked.error) throw asked.error
    if (contacts.error) throw contacts.error
    for (const r of asked.data || []) if (byPhone.delete(r.phone as string)) recent++
    for (const c of contacts.data || []) if (!known.has(digits(c.phone))) known.set(digits(c.phone), c as never)
  }
  const now = new Date().toISOString()
  const rows = Array.from(byPhone.values()).map(t => {
    const c = known.get(t.phone)
    return {
      user_id: p.userId, token: randomCode(10), phone: t.phone, name: t.name || c?.name || null, contact_id: t.contactId || c?.id || null,
      trigger: 'manual', language: customerLang(p.settings, c?.variables && typeof c.variables === 'object' ? c.variables : null), status: 'scheduled', send_at: now,
    }
  })
  const out: ReviewRequestRow[] = []
  for (let i = 0; i < rows.length; i += 500) {
    const { data, error } = await db().from('review_requests').insert(rows.slice(i, i + 500)).select('id, user_id, token, phone, name, contact_id, language')
    if (error) throw error
    out.push(...((data || []) as ReviewRequestRow[]))
  }
  return { rows: out, invalid, recent }
}

/** Send one scheduled request now (runner, or "send now" in the dashboard). */
export async function sendReviewRequest(row: ReviewRequestRow, settings: GrowthSettings): Promise<GrowthSendResult & { retry?: boolean }> {
  const now = Date.now()
  const { data: claimed } = await db().from('review_requests').update({ status: 'sent', sent_at: new Date(now).toISOString() })
    .eq('id', row.id).eq('status', 'scheduled').select('id').maybeSingle()
  if (!claimed) return { ok: false, code: 'already_sent' }
  const lang = customerLang(settings, null, row.language)
  const company = await companyName(row.user_id, settings)
  const text = renderTemplate(textFor('review_request', lang, settings.reviews.message), { name: firstName(row.name), company, link: reviewLink(row.token) })
  const r = await sendGrowthMessage({ userId: row.user_id, phone: row.phone, text, settings, contactId: row.contact_id, kind: 'review_request' })
  if (r.ok) return r
  const error = (r.code || r.error || 'failed').slice(0, 200)
  // While it waits, sent_at keeps the first try.
  const first = row.sent_at || new Date(now).toISOString()
  const retry = !isFinalFailure(r.code && r.code !== 'send_failed' ? r.code : r.errorCode || r.error) && now - Date.parse(first) < RETRY_FOR
  await db().from('review_requests').update(retry ? { status: 'scheduled', error, sent_at: first, send_at: new Date(now + RETRY_EVERY).toISOString() } : { status: 'failed', error })
    .eq('id', row.id).eq('status', 'sent')
  return { ...r, retry }
}

export async function findByToken(token: string) {
  if (!/^[A-Z0-9]{6,20}$/.test(String(token || ''))) return null
  const { data } = await db().from('review_requests').select('*').eq('token', token).maybeSingle()
  return data as (Record<string, any> & { id: string; user_id: string; status: string }) | null
}

const ORDER = ['scheduled', 'sent', 'opened', 'rated', 'feedback', 'clicked'] as const
/** Status only moves forward (opened never overwrites rated, …). */
export function laterStatus(current: string, next: string): string {
  const a = ORDER.indexOf(current as (typeof ORDER)[number]), b = ORDER.indexOf(next as (typeof ORDER)[number])
  return b > a ? next : current
}
