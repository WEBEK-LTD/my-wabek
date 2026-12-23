import type { NextApiRequest, NextApiResponse } from 'next'
import { requireJourneys, sendError, isUuid } from '@/lib/journeys/server'
import { getJourney, journeyStats } from '@/lib/journeys/store'

/** GET /api/journeys/:id/stats?version=N — live per-node stats (entered, waiting, converted, exited, failed). */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return res.status(405).json({ error: 'Method not allowed' }) }
  const ctx = await requireJourneys(req, res, 'journeys', { lapsed: true })
  if (!ctx) return
  const id = String(req.query.id || '')
  if (!isUuid(id)) return res.status(404).json({ error: 'Journey not found', code: 'not_found' })
  try {
    const j = await getJourney(ctx.db, ctx.userId, id)
    const v = parseInt(String(req.query.version || ''), 10)
    const version = Number.isInteger(v) && v > 0 ? v : Number(j.published_version) || 0
    if (!version) return res.status(200).json({ version: 0, nodes: {}, totals: {} })
    return res.status(200).json(await journeyStats(ctx.db, ctx.userId, id, version))
  } catch (e) { return sendError(res, e) }
}
