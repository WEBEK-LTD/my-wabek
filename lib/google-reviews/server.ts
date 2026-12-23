// Google reviews monitoring — database side + sync. Server-side only.
//
// Sync (cron every 30 min, or "Sync now"): pull the location's reviews updated
// since the last sync, upsert them, then for each review seen for the FIRST
// time (never for the history imported by the very first sync):
//   • in-app alert (notifications, codes google_review_new / _negative)
//   • rated ≤ threshold and auto-ticket on and the plan has the help desk →
//     a ticket in lib/crm-support (createTicket), linked on the review
//   • best-effort attribution to a review request sent by lib/growth
import { supabaseAdmin } from '@/lib/supabase'
import { insertCodedNotification } from '@/lib/notification-codes'
import { sendMobilePush } from '@/lib/mobile-push'
import { getUserPlanOrThrow } from '@/lib/middleware'
import { hasChFeature } from '@/lib/channels/plan'
import {
  computeStats, diffReviews, isNegative, matchRequest, mergePages, v4LocationPath,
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

export interface SyncResult { ok: boolean; fetched: number; created: number; updated: number; alerts: number; tickets: number; error?: string; auth?: boolean }

/** Pull and store the reviews of one account. Never throws. */
export async function syncAccount(db: DB, c: Connection, opts: { now?: Date } = {}): Promise<SyncResult> {
  const out: SyncResult = { ok: false, fetched: 0, created: 0, updated: 0, alerts: 0, tickets: 0 }
  const path = v4LocationPath(c.account_name, c.location_name)
  if (!c.refresh_token || !path) return { ...out, error: 'not_connected' }
  const now = opts.now || new Date()
  try {
    const token = await accessToken(c)
    // Back of the queue now: a sync that is cut off must not come up first in every run.
    await db.from('google_review_connections').update({ last_synced_at: now.toISOString() }).eq('user_id', c.user_id)
    // A small overlap so edits that land during a sync are not missed.
    const since = c.initial_sync_done && c.last_success_at ? new Date(Date.parse(c.last_success_at) - 3_600_000).toISOString() : null
    const { pages, average, total } = await fetchReviews(token, path, since, 40, Date.now() + FETCH_MS)
    const incoming = mergePages(pages)
    out.fetched = incoming.length

    const known: KnownReview[] = []
    for (let i = 0; i < incoming.length; i += 200) {
      const ids = incoming.slice(i, i + 200).map(r => r.review_id)
      const { data, error } = await db.from('google_reviews').select('review_id, review_updated_at, reply, star')
        .eq('user_id', c.user_id).eq('location_name', c.location_name!).in('review_id', ids)
      if (error) throw error
      known.push(...((data || []) as KnownReview[]))
    }
    const { created, updated } = diffReviews(known, incoming)
    const stamp = now.toISOString()

    // Changed reviews: rating / text / reply edited on Google.
    for (const r of updated) {
      const { error } = await db.from('google_reviews').update({ ...r, updated_at: stamp })
        .eq('user_id', c.user_id).eq('location_name', c.location_name!).eq('review_id', r.review_id)
      if (error) throw error
    }
    out.updated = updated.length

    // New reviews: the first sync only imports history (no alerts, no tickets).
    const live = c.initial_sync_done
    if (!live) {
      for (let i = 0; i < created.length; i += 500) {
        const { data, error } = await db.from('google_reviews').upsert(created.slice(i, i + 500).map(r => ({
          ...r, user_id: c.user_id, location_name: c.location_name, first_seen_at: stamp, request_id: null, contact_id: null, notified_at: stamp,
        })), { onConflict: 'user_id,location_name,review_id', ignoreDuplicates: true }).select('id')
        if (error) throw error
        out.created += data?.length || 0
      }
    }
    const recentSince = now.getTime() - RECENT_REVIEW_DAYS * 86_400_000
    const candidates = live && created.length
      ? await recentRequests(db, c.user_id, new Date(now.getTime() - 45 * 86_400_000).toISOString()) : []
    const ticketsOk = live && c.auto_ticket && created.some(r => isNegative(r.star, c.negative_threshold)) && await helpdeskAllowed(c.user_id)
    const sorted = [...(live ? created : [])].sort((a, b) => (b.review_created_at || '').localeCompare(a.review_created_at || ''))
    for (const r of sorted) {
      const match = matchRequest(r, candidates)
      const recent = Date.parse(r.review_created_at || stamp) >= recentSince
      const negative = isNegative(r.star, c.negative_threshold)
      const row: Record<string, unknown> = {
        ...r, user_id: c.user_id, location_name: c.location_name, first_seen_at: stamp,
        request_id: match?.id || null, contact_id: match?.contact_id || null,
        notified_at: null,
      }
      const { data: ins, error } = await db.from('google_reviews').upsert(row, { onConflict: 'user_id,location_name,review_id', ignoreDuplicates: true }).select('id')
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
      await db.from('google_reviews').update(patch).eq('id', id)
    }

    await db.from('google_review_connections').update({
      last_synced_at: stamp, last_success_at: stamp, last_sync_error: null, initial_sync_done: true,
      ...(average !== null ? { average_rating: Math.round(average * 100) / 100 } : {}),
      ...(total !== null ? { total_review_count: total } : {}),
      updated_at: stamp,
    }).eq('user_id', c.user_id)
    return { ...out, ok: true }
  } catch (e) {
    const authErr = e instanceof GoogleAuthError
    const msg = authErr ? 'google_auth' : googleErrText(e)
    console.error(`[google-reviews] sync failed user=${c.user_id}:`, msg)
    await db.from('google_review_connections').update({ last_sync_error: msg.slice(0, 300), last_synced_at: now.toISOString(), updated_at: now.toISOString() }).eq('user_id', c.user_id)
    return { ...out, error: msg, auth: authErr }
  }
}

/** Cron: accounts synced least recently first, within a time budget. */
export async function runGoogleReviewsSync(budgetMs = 12_000): Promise<{ accounts: number; created: number; failed: number }> {
  const db = supabaseAdmin()
  const started = Date.now()
  const stale = new Date(Date.now() - 25 * 60_000).toISOString()
  const { data, error } = await db.from('google_review_connections').select('*')
    .not('refresh_token', 'is', null).not('location_name', 'is', null)
    .or(`last_synced_at.is.null,last_synced_at.lt.${stale}`)
    .order('last_synced_at', { ascending: true, nullsFirst: true }).limit(25)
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
  }
  return { accounts, created, failed }
}

export interface StoredReview extends ReviewRow {
  id: string; ticket_id: string | null; request_id: string | null; contact_id: string | null; first_seen_at: string; replied_by: string | null
}

export async function reviewStats(db: DB, c: Connection): Promise<ReviewStats> {
  const { data, error } = await db.from('google_reviews').select('star, reply, review_created_at')
    .eq('user_id', c.user_id).eq('location_name', c.location_name || '').limit(10000)
  if (error) throw error
  return computeStats((data || []) as { star: number | null; reply: string | null; review_created_at: string | null }[], c.negative_threshold)
}

/** Review requests (lib/growth) of the last 30 days next to the Google reviews received. */
export async function requestsSummary(db: DB, c: Connection, now: Date = new Date()) {
  const since = new Date(now.getTime() - 30 * 86_400_000).toISOString()
  const [req, clicked, got, attributed] = await Promise.all([
    db.from('review_requests').select('id', { count: 'exact', head: true }).eq('user_id', c.user_id).not('status', 'in', '(scheduled,failed,skipped)').gte('sent_at', since),
    db.from('review_requests').select('id', { count: 'exact', head: true }).eq('user_id', c.user_id).eq('status', 'clicked').gte('sent_at', since),
    db.from('google_reviews').select('id', { count: 'exact', head: true }).eq('user_id', c.user_id).eq('location_name', c.location_name || '').gte('review_created_at', since),
    db.from('google_reviews').select('id', { count: 'exact', head: true }).eq('user_id', c.user_id).eq('location_name', c.location_name || '').not('request_id', 'is', null).gte('review_created_at', since),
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
