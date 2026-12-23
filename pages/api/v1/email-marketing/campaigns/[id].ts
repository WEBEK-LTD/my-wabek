import type { NextApiRequest, NextApiResponse } from 'next'
import { v1DbError, v1EmailMarketing } from '@/lib/email-marketing/api-v1'
import { isUuid, publicStats } from '@/lib/email-marketing/api-v1-core'
import { campaignStats, EMPTY_STATS } from '@/lib/email-marketing/server'

const FIELDS = 'id, name, subject, preheader, from_name, status, language, audience, scheduled_at, started_at, completed_at, total, last_error, created_at, updated_at'

// GET /api/v1/email-marketing/campaigns/{id} — one campaign with its counters
// (total, queued, sent, delivered, failed, bounced, complained, unsubscribed, opened, clicked).
// Permission: contacts:read.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const g = await v1EmailMarketing(req, res, { methods: ['GET'], permission: () => 'contacts:read' })
  if (!g) return
  const id = String(req.query.id || '')
  if (!isUuid(id)) return res.status(400).json({ error: 'Invalid id', code: 'invalid_id' })
  try {
    const { data, error } = await g.db.from('email_mkt_campaigns').select(FIELDS).eq('id', id).eq('user_id', g.ownerId).is('deleted_at', null).maybeSingle()
    if (error) throw error
    if (!data) return res.status(404).json({ error: 'Campaign not found', code: 'not_found' })
    const stats = (await campaignStats(g.db, g.ownerId, [id])).get(id) || EMPTY_STATS
    return res.status(200).json({ campaign: data, stats: publicStats(stats) })
  } catch (e) { return v1DbError(res, e, 'campaign') }
}
