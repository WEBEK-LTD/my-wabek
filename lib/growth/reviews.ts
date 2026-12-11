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
import { publicBaseUrl, sendGrowthMessage, findContact } from './send'
import { companyName, customerLang, type GrowthSettings } from './settings'

const db = () => supabaseAdmin()

export type ReviewTrigger = 'manual' | 'purchase' | 'conversation_closed' | 'api'

export const reviewLink = (token: string) => `${publicBaseUrl()}/rv/${token}`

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

/** Send one scheduled request now (runner, or "send now" in the dashboard). */
export async function sendReviewRequest(row: { id: string; user_id: string; token: string; phone: string; name: string | null; contact_id: string | null; language: string }, settings: GrowthSettings) {
  const { data: claimed } = await db().from('review_requests').update({ status: 'sent', sent_at: new Date().toISOString() })
    .eq('id', row.id).eq('status', 'scheduled').select('id').maybeSingle()
  if (!claimed) return { ok: false, code: 'already_sent' }
  const lang = customerLang(settings, null, row.language)
  const company = await companyName(row.user_id, settings)
  const text = renderTemplate(textFor('review_request', lang, settings.reviews.message), { name: firstName(row.name), company, link: reviewLink(row.token) })
  const r = await sendGrowthMessage({ userId: row.user_id, phone: row.phone, text, settings, contactId: row.contact_id, kind: 'review_request' })
  if (!r.ok) await db().from('review_requests').update({ status: 'failed', error: (r.code || r.error || 'failed').slice(0, 200) }).eq('id', row.id)
  return r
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
