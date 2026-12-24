// Google reviews monitoring — database side + sync. Server-side only.
//
// Sync (cron every 30 min, or "Sync now"): pull the location's reviews updated
// since the last sync (and once a week all of them, to find the deleted ones), upsert them, then for each review seen for the FIRST
// time (never for the history imported by the very first sync):
//   • in-app alert (notifications, codes google_review_new / _negative)
//   • rated ≤ threshold and auto-ticket on and the plan has the help desk →
//     a ticket in lib/crm-support (createTicket), linked on the review
//   • best-effort attribution to a review request sent by lib/growth
import { supabaseAdmin } from '@/lib/supabase'
import { kickCronRoute } from '@/lib/cron-kick'
import { insertCodedNotification } from '@/lib/notification-codes'
import { sendMobilePush } from '@/lib/mobile-push'
import { getUserPlanOrThrow } from '@/lib/middleware'
import { hasChFeature } from '@/lib/channels/plan'
import {
  diffReviews, isNegative, matchRequest, mergePages, statsFrom, v4LocationPath,
  type KnownReview, type RequestCandidate, type ReviewRow, type ReviewStats,
} from './core'
import { GoogleAuthError, accessToken, fetchReviews, googleErrText } from './google'

type DB = ReturnType<typeof supabaseAdmin>

export interface Connection {
  user_id: string
  refresh_token: string | null
  google_email: string | null
  account_name: string | null
  location_name: string | null
  location_title: string | null
  location_address: string | null
  review_url: string | null
  maps_url: string | null
  alerts_enabled: boolean
  negative_threshold: number
  auto_ticket: boolean
  initial_sync_done: boolean
  total_review_count: number | null
  average_rating: number | null
  /** Last try, worked or not: the order of the queue. */
  last_synced_at: string | null
  /** Last sync that worked: the next one reads everything since. */
  last_success_at?: string | null
  last_sync_error: string | null
  /** The pass over all reviews that is under way, and the page it goes on with. */
  pass_started_at?: string | null
  pass_token?: string | null
  last_pass_at?: string | null
  connected_at: string | null
}

/** What the browser may see of a connection (never the token). */
export function publicConnection(c: Connection | null) {
  if (!c || !c.refresh_token) return null
  return {
    google_email: c.google_email, account_name: c.account_name, location_name: c.location_name,
    location_title: c.location_title, location_address: c.location_address, review_url: c.review_url, maps_url: c.maps_url,
    alerts_enabled: c.alerts_enabled, negative_threshold: c.negative_threshold, auto_ticket: c.auto_ticket,
    total_review_count: c.total_review_count, average_rating: c.average_rating === null ? null : Number(c.average_rating),
    last_synced_at: c.last_synced_at, last_sync_error: c.last_sync_error, connected_at: c.connected_at,
    importing: !!c.location_name && !c.initial_sync_done,
  }
}

export async function loadConnection(db: DB, userId: string): Promise<Connection | null> {
  const { data, error } = await db.from('google_review_connections').select('*').eq('user_id', userId).maybeSingle()
  if (error) throw error
  return (data as Connection | null) || null
}

const preview = (s: string | null, n = 120) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim()
  return t.length > n ? `${t.slice(0, n - 1)}…` : t
}

const MAX_ALERTS_PER_SYNC = 5
/** After a longer outage the older reviews are stored without an alert or a ticket. */
export const RECENT_REVIEW_DAYS = 14
/** Longest time spent reading pages of one account (a function ends after about 26 s). */
const FETCH_MS = 12_000
/** All pages are read again this often: only that shows which reviews were deleted on Google. */
const PASS_EVERY = 7 * 86_400_000
const PASS_PAGES = 5

async function helpdeskAllowed(userId: string): Promise<boolean> {
  try { return (await getUserPlanOrThrow(userId))?.allow_helpdesk === true } catch { return false }
}

async function openTicket(c: Connection, r: ReviewRow & { contact_id?: string | null }): Promise<string | null> {
  try {
    const { createTicket } = await import('@/lib/crm-support/tickets')
    const who = r.reviewer_name || 'Google'
    const lines = [
      `${r.star ?? '?'}★ — ${who} — ${c.location_title || c.location_name || ''}`.trim(),
      '',
      r.comment || '—',
      '',
      c.maps_url ? c.maps_url : '',
    ].filter((l, i, a) => !(l === '' && a[i - 1] === ''))
    const res = await createTicket(c.user_id, null, {
      subject: `★${r.star ?? '?'} · ${who} · Google`.slice(0, 200),
      description: lines.join('\n').trim().slice(0, 8000),
      priority: (r.star ?? 3) <= 1 ? 'high' : 'normal',
      source: 'api',
      tags: ['google-review'],
      contact_id: r.contact_id || null,
    })
    if (!res.ok) { console.error('[google-reviews] ticket failed:', res.error); return null }
    return res.ticket.id
  } catch (e) {
    console.error('[google-reviews] ticket error:', (e as Error)?.message)
    return null
  }
}

async function recentRequests(db: DB, userId: string, since: string): Promise<RequestCandidate[]> {
  const { data, error } = await db.from('review_requests')
    .select('id, name, contact_id, sent_at, status')
    .eq('user_id', userId).in('status', ['sent', 'opened', 'rated', 'clicked', 'feedback']).gte('sent_at', since)
    .order('sent_at', { ascending: false }).limit(500)
  if (error) return [] // growth tables missing → no attribution
  return (data || []) as RequestCandidate[]
}

export interface SyncResult {
  ok: boolean; fetched: number; created: number; updated: number; alerts: number; tickets: number; error?: string; auth?: boolean
  /** Reviews are left to read: to be called again. */
  more?: boolean
}

/** Store what Google sent. Reviews of the import get no alert and no ticket. */
async function store(db: DB, c: Connection, incoming: ReviewRow[], now: Date, out: SyncResult) {
  const mine = () => db.from('google_reviews')
  const stamp = now.toISOString()
  out.fetched += incoming.length
  const known: KnownReview[] = []
  for (let i = 0; i < incoming.length; i += 200) {
    const ids = incoming.slice(i, i + 200).map(r => r.review_id)
    // On Google now, also when it had been counted as deleted.
    const { data, error } = await mine().update({ seen_at: stamp, deleted_at: null }).eq('user_id', c.user_id).eq('location_name', c.location_name!).in('review_id', ids)
      .select('review_id, review_updated_at, reply, star')
    if (error) throw error
    known.push(...((data || []) as KnownReview[]))
  }
  const { created, updated } = diffReviews(known, incoming)

  // Changed reviews: rating / text / reply edited on Google.
  for (const r of updated) {
    const { error } = await mine().update({ ...r, updated_at: stamp })
      .eq('user_id', c.user_id).eq('location_name', c.location_name!).eq('review_id', r.review_id)
    if (error) throw error
  }
  out.updated += updated.length
  if (!created.length) return

  // New reviews: the first import only brings history.
  if (!c.initial_sync_done) {
    for (let i = 0; i < created.length; i += 500) {
      const { data, error } = await mine().upsert(created.slice(i, i + 500).map(r => ({
        ...r, user_id: c.user_id, location_name: c.location_name, first_seen_at: stamp, seen_at: stamp, request_id: null, contact_id: null, notified_at: stamp,
      })), { onConflict: 'user_id,location_name,review_id', ignoreDuplicates: true }).select('id')
      if (error) throw error
      out.created += data?.length || 0
    }
    return
  }
  const recentSince = now.getTime() - RECENT_REVIEW_DAYS * 86_400_000
  const candidates = await recentRequests(db, c.user_id, new Date(now.getTime() - 45 * 86_400_000).toISOString())
  const ticketsOk = c.auto_ticket && created.some(r => isNegative(r.star, c.negative_threshold)) && await helpdeskAllowed(c.user_id)
  for (const r of [...created].sort((a, b) => (b.review_created_at || '').localeCompare(a.review_created_at || ''))) {
    const match = matchRequest(r, candidates)
    const recent = Date.parse(r.review_created_at || stamp) >= recentSince
    const negative = isNegative(r.star, c.negative_threshold)
    const row: Record<string, unknown> = {
      ...r, user_id: c.user_id, location_name: c.location_name, first_seen_at: stamp, seen_at: stamp,
      request_id: match?.id || null, contact_id: match?.contact_id || null,
      notified_at: null,
    }
    const { data: ins, error } = await mine().upsert(row, { onConflict: 'user_id,location_name,review_id', ignoreDuplicates: true }).select('id')
    if (error) throw error
    if (!ins?.length) continue // a concurrent sync stored it first
    out.created++
    const id = ins[0].id as string
    const patch: Record<string, unknown> = { notified_at: stamp }
    if (negative && ticketsOk && recent) {
      const ticketId = await openTicket(c, { ...r, contact_id: match?.contact_id || null })
      if (ticketId) { patch.ticket_id = ticketId; out.tickets++ }
    }
    if (c.alerts_enabled && recent && out.alerts < MAX_ALERTS_PER_SYNC) {
      out.alerts++
      const params = { stars: r.star ?? '?', name: r.reviewer_name || '—', place: c.location_title || '—', preview: preview(r.comment) || '—' }
      await insertCodedNotification({
        userId: c.user_id, type: negative ? 'warning' : 'info', code: negative ? 'google_review_negative' : 'google_review_new', params,
        title: negative ? `${params.stars}★ Google review needs attention` : `New ${params.stars}★ Google review`,
        body: `${params.name} on ${params.place}: ${params.preview}`,
        link: `/dashboard/google-reviews?review=${encodeURIComponent(r.review_id)}`,
      })
      await sendMobilePush(c.user_id, negative ? 'google_review_negative' : 'google_review_new', { stars: params.stars, name: params.name, preview: params.preview },
        { review_id: id, ...(typeof patch.ticket_id === 'string' ? { ticket_id: patch.ticket_id } : {}) })
    }
    await mine().update(patch).eq('id', id)
  }
}

/**
 * Pull and store the reviews of one account. Never throws.
 * Two readings: what is new since the last sync, and a pass over all pages (the
 * import, and once a week the search for reviews deleted on Google). The pass goes
 * on where it stopped (`pass_token`), over as many calls as it takes.
 */
export async function syncAccount(db: DB, c: Connection, opts: { now?: Date } = {}): Promise<SyncResult> {
  const out: SyncResult = { ok: false, fetched: 0, created: 0, updated: 0, alerts: 0, tickets: 0 }
  const path = v4LocationPath(c.account_name, c.location_name)
  if (!c.refresh_token || !path) return { ...out, error: 'not_connected' }
  const now = opts.now || new Date()
  const stamp = now.toISOString()
  const until = Date.now() + FETCH_MS
  // Only while this location is the chosen one.
  const save = (patch: Record<string, unknown>) => db.from('google_review_connections').update({ ...patch, updated_at: new Date().toISOString() })
    .eq('user_id', c.user_id).eq('location_name', c.location_name!)
  const must = async (q: PromiseLike<{ error: unknown }>) => { const { error } = await q; if (error) throw error }
  const figures = (average: number | null, total: number | null) => ({
    ...(average !== null ? { average_rating: Math.round(average * 100) / 100 } : {}),
    ...(total !== null ? { total_review_count: total } : {}),
  })
  let resumed = false
  try {
    const token = await accessToken(c)
    // Back of the queue now: a sync that is cut off must not come up first in every run.
    await save({ last_synced_at: stamp })

    let passFrom = c.pass_started_at || null
    if (c.initial_sync_done) {
      // A small overlap so edits that land during a sync are not missed.
      const since = c.last_success_at ? new Date(Date.parse(c.last_success_at) - 3_600_000).toISOString() : null
      const r = await fetchReviews(token, path, since, 40, until)
      await store(db, c, mergePages(r.pages), now, out)
      // More than one reading holds (after a long outage): the pass brings the rest.
      if (!passFrom && (r.next || !c.last_pass_at || now.getTime() - Date.parse(c.last_pass_at) > PASS_EVERY)) passFrom = stamp
      await must(save({ last_success_at: stamp, last_sync_error: null, ...(passFrom && !c.pass_started_at ? { pass_started_at: passFrom, pass_token: null } : {}), ...figures(r.average, r.total) }))
    } else if (!passFrom) {
      passFrom = stamp
      await must(save({ pass_started_at: passFrom, pass_token: null }))
    }

    let next = c.pass_started_at ? c.pass_token || '' : ''
    resumed = !!next
    while (passFrom) {
      if (Date.now() > until) { out.more = true; break }
      const r = await fetchReviews(token, path, null, PASS_PAGES, until, next)
      resumed = false
      await store(db, c, mergePages(r.pages), now, out)
      if (r.next) {
        next = r.next
        await must(save({ pass_token: next, last_sync_error: null, ...figures(r.average, r.total) }).eq('pass_started_at', passFrom))
        continue
      }
      await finishPass(db, c, passFrom, r.total)
      // The next sync reads everything since the pass began.
      await must(save({
        pass_started_at: null, pass_token: null, last_pass_at: new Date().toISOString(), last_sync_error: null,
        ...(c.initial_sync_done ? {} : { initial_sync_done: true, last_success_at: passFrom }), ...figures(r.average, r.total),
      }).eq('pass_started_at', passFrom))
      passFrom = null
    }
    return { ...out, ok: true }
  } catch (e) {
    const authErr = e instanceof GoogleAuthError
    const msg = authErr ? 'google_auth' : googleErrText(e)
    console.error(`[google-reviews] sync failed user=${c.user_id}:`, msg)
    // Google no longer knows the page to go on with: from the first page next time.
    const stale = resumed && (e as { response?: { status?: number } })?.response?.status === 400
    await save({ last_sync_error: msg.slice(0, 300), last_synced_at: stamp, ...(stale ? { pass_token: null } : {}) })
    return { ...out, error: msg, auth: authErr }
  }
}

/** All pages were read: what none of them held is no longer on Google. */
async function finishPass(db: DB, c: Connection, from: string, total: number | null) {
  const of = (q: any) => q.eq('user_id', c.user_id).eq('location_name', c.location_name!)
  const { count, error } = await of(db.from('google_reviews').select('id', { count: 'exact', head: true })).gte('seen_at', from)
  if (error) throw error
  // Google counts clearly more than it listed: an incomplete answer, nothing is concluded from it.
  if (total !== null && (count || 0) < total * 0.9) return
  const gone = await of(db.from('google_reviews').update({ deleted_at: new Date().toISOString() })).is('deleted_at', null).or(`seen_at.is.null,seen_at.lt.${from}`)
  if (gone.error) throw gone.error
}

const RUN = '/api/google-reviews/run'
/** Goes on with one account in a request of its own. false: it could not be started. */
export const kickSync = async (userId: string) => process.env.CAMPAIGN_SELF_CHAIN !== '0' && await kickCronRoute(RUN, { user_id: userId }, 1500)

/** One account (an import under way), or the accounts synced least recently first, within a time budget. */
export async function runGoogleReviewsSync(budgetMs = 12_000, only?: string): Promise<{ accounts: number; created: number; failed: number }> {
  const db = supabaseAdmin()
  const started = Date.now()
  const stale = new Date(Date.now() - 25 * 60_000).toISOString()
  const due = db.from('google_review_connections').select('*').not('refresh_token', 'is', null).not('location_name', 'is', null)
  const { data, error } = await (only ? due.eq('user_id', only)
    : due.or(`last_synced_at.is.null,last_synced_at.lt.${stale}`).order('last_synced_at', { ascending: true, nullsFirst: true }).limit(25))
  if (error) { console.error('[google-reviews] cron load failed:', error.message); return { accounts: 0, created: 0, failed: 0 } }
  let accounts = 0, created = 0, failed = 0
  for (const c of (data || []) as Connection[]) {
    if (Date.now() - started > budgetMs) break
    if (!(await hasChFeature(c.user_id, 'allow_google_reviews'))) {
      // Not in the plan (any more): back of the queue.
      await db.from('google_review_connections').update({ last_synced_at: new Date().toISOString() }).eq('user_id', c.user_id)
      continue
    }
    const r = await syncAccount(db, c)
    accounts++
    created += r.created
    if (!r.ok) failed++
    else if (r.more) await kickSync(c.user_id)
  }
  return { accounts, created, failed }
}

export interface StoredReview extends ReviewRow {
  id: string; ticket_id: string | null; request_id: string | null; contact_id: string | null; first_seen_at: string; replied_by: string | null
}

export async function reviewStats(db: DB, c: Connection): Promise<ReviewStats> {
  const { data, error } = await db.rpc('google_review_stats', { p_user: c.user_id, p_location: c.location_name || '', p_threshold: c.negative_threshold })
  if (error) throw error
  return statsFrom(Array.isArray(data) ? data[0] : data)
}

/** Review requests (lib/growth) of the last 30 days next to the Google reviews received. */
export async function requestsSummary(db: DB, c: Connection, now: Date = new Date()) {
  const since = new Date(now.getTime() - 30 * 86_400_000).toISOString()
  const [req, clicked, got, attributed] = await Promise.all([
    db.from('review_requests').select('id', { count: 'exact', head: true }).eq('user_id', c.user_id).not('status', 'in', '(scheduled,failed,skipped)').gte('sent_at', since),
    db.from('review_requests').select('id', { count: 'exact', head: true }).eq('user_id', c.user_id).not('clicked_at', 'is', null).gte('sent_at', since),
    db.from('google_reviews').select('id', { count: 'exact', head: true }).eq('user_id', c.user_id).eq('location_name', c.location_name || '').is('deleted_at', null).gte('review_created_at', since),
    db.from('google_reviews').select('id', { count: 'exact', head: true }).eq('user_id', c.user_id).eq('location_name', c.location_name || '').is('deleted_at', null).not('request_id', 'is', null).gte('review_created_at', since),
  ])
  const available = !req.error
  return {
    available,
    requests_sent: available ? req.count || 0 : 0,
    requests_clicked: available && !clicked.error ? clicked.count || 0 : 0,
    reviews_received: got.count || 0,
    reviews_attributed: attributed.count || 0,
  }
}
