import type { NextApiRequest, NextApiResponse } from 'next'
import { v1DbError, v1EmailMarketing } from '@/lib/email-marketing/api-v1'
import { campaignStatus, pageParams, pagination, publicStats } from '@/lib/email-marketing/api-v1-core'
import { campaignStats, EMPTY_STATS, sentThisMonth } from '@/lib/email-marketing/server'

const FIELDS = 'id, name, subject, status, language, scheduled_at, started_at, completed_at, total, last_error, created_at, updated_at'

// GET /api/v1/email-marketing/campaigns — the account's email campaigns, newest first,
// each with its counters. Query: status, page, limit (≤ 100). Permission: contacts:read.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const g = await v1EmailMarketing(req, res, { methods: ['GET'], permission: () => 'contacts:read' })
  if (!g) return
  const { page, limit } = pageParams(req.query)
  const status = campaignStatus(req.query.status)
  try {
    let q = g.db.from('email_mkt_campaigns').select(FIELDS, { count: 'exact' }).eq('user_id', g.ownerId).is('deleted_at', null)
    if (status) q = q.eq('status', status)
    const { data, count, error } = await q.order('created_at', { ascending: false }).range((page - 1) * limit, page * limit - 1)
    if (error) throw error
    const rows = (data || []) as Array<Record<string, unknown> & { id: string }>
    const [stats, sent] = await Promise.all([
      rows.length ? campaignStats(g.db, g.ownerId, rows.map(r => r.id)) : Promise.resolve(new Map()),
      sentThisMonth(g.db, g.ownerId),
    ])
    return res.status(200).json({
      campaigns: rows.map(r => ({ ...r, stats: publicStats(stats.get(r.id) || EMPTY_STATS) })),
      usage: { sent_this_month: sent, limit: g.plan.limits.max_email_sends_month },
      pagination: pagination(page, limit, count || 0),
    })
  } catch (e) { return v1DbError(res, e, 'campaigns') }
}
