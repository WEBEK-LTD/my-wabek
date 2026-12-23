import type { NextApiRequest, NextApiResponse } from 'next'
import { requireChannels, chDbError } from '@/lib/channels/plan'
import { parseFilter, parseSettings } from '@/lib/google-reviews/core'
import { totalPastEnd } from '@/lib/contacts-query'
import { gbpConfig } from '@/lib/google-reviews/google'
import { loadConnection, publicConnection, requestsSummary, reviewStats } from '@/lib/google-reviews/server'

const PAGE = 25
const REVIEW_COLS = 'id, review_id, star, comment, reviewer_name, reviewer_photo_url, is_anonymous, review_created_at, review_updated_at, reply, reply_updated_at, ticket_id, request_id, contact_id, first_seen_at'

// GET  /api/google-reviews?filter=all|unanswered|negative&page=1[&review=<id>]
//      → { configured, connection, stats, summary, reviews, has_more, templates }
// PUT  /api/google-reviews { alerts_enabled?, negative_threshold? (1–3), auto_ticket? }
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireChannels(req, res, { area: 'channels', feature: 'allow_google_reviews' })
  if (!ctx) return
  const { db, ownerId } = ctx
  try {
    if (req.method === 'GET') {
      res.setHeader('Cache-Control', 'no-store')
      const conn = await loadConnection(db, ownerId)
      const pub = publicConnection(conn)
      const { data: templates, error: tErr } = await db.from('google_review_templates').select('id, name, body, updated_at')
        .eq('user_id', ownerId).order('name').limit(100)
      if (tErr) throw tErr
      if (!conn || !pub || !conn.location_name) {
        return res.status(200).json({ configured: !!(await gbpConfig()), connection: pub, stats: null, summary: null, reviews: [], has_more: false, templates: templates || [] })
      }
      const filter = parseFilter(req.query.filter)
      const page = Math.min(Math.max(parseInt(String(req.query.page || '1'), 10) || 1, 1), 10_000)
      let q = db.from('google_reviews').select(REVIEW_COLS, { count: 'exact' })
        .eq('user_id', ownerId).eq('location_name', conn.location_name)
        .is('deleted_at', null).order('review_created_at', { ascending: false, nullsFirst: false }).order('id')
        .range((page - 1) * PAGE, page * PAGE - 1)
      if (filter === 'unanswered') q = q.is('reply', null)
      if (filter === 'negative') q = q.lte('star', conn.negative_threshold)
      if (typeof req.query.review === 'string' && req.query.review.length <= 300) q = q.eq('review_id', req.query.review)
      const { data: reviews, error, count } = await q
      if (error && !totalPastEnd(error)) throw error
      const [stats, summary] = await Promise.all([reviewStats(db, conn), requestsSummary(db, conn)])
      // Ticket numbers for the linked tickets (help desk, lib/crm-support).
      const ticketIds = (reviews || []).map(r => r.ticket_id).filter(Boolean) as string[]
      let tickets: Record<string, number> = {}
      if (ticketIds.length) {
        const { data: t } = await db.from('helpdesk_tickets').select('id, number').eq('user_id', ownerId).in('id', ticketIds)
        tickets = Object.fromEntries((t || []).map(x => [x.id as string, x.number as number]))
      }
      return res.status(200).json({
        configured: !!(await gbpConfig()), connection: pub, stats, summary,
        reviews: (reviews || []).map(r => ({ ...r, ticket_number: r.ticket_id ? tickets[r.ticket_id] ?? null : null })),
        has_more: (count || 0) > page * PAGE, total: count || 0, templates: templates || [],
      })
    }

    if (req.method === 'PUT') {
      const patch = parseSettings((req.body || {}) as Record<string, unknown>)
      if (!patch) return res.status(400).json({ error: 'Invalid settings', code: 'invalid_fields' })
      const conn = await loadConnection(db, ownerId)
      if (!conn?.refresh_token) return res.status(409).json({ error: 'Connect Google first', code: 'not_connected' })
      const { data, error } = await db.from('google_review_connections').update({ ...patch, updated_at: new Date().toISOString() })
        .eq('user_id', ownerId).select('*').single()
      if (error) throw error
      return res.status(200).json({ connection: publicConnection(data as never) })
    }

    return res.status(405).json({ error: 'Method not allowed' })
  } catch (e) {
    return chDbError(res, e, 'google-reviews')
  }
}
