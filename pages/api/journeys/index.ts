import type { NextApiRequest, NextApiResponse } from 'next'
import { refusePlan, requireJourneys, sendError } from '@/lib/journeys/server'
import { createJourney, listJourneys } from '@/lib/journeys/store'

/**
 * GET  /api/journeys   journeys (not archived) with totals and a step summary
 * POST /api/journeys   { name, template?, lang? } → a draft (from a starter template)
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const write = req.method === 'POST'
  const ctx = await requireJourneys(req, res, 'journeys', { write, lapsed: !write })
  if (!ctx) return
  try {
    if (req.method === 'GET') {
      const journeys = await listJourneys(ctx.db, ctx.userId)
      if (!ctx.access.journeys && !journeys.length) return refusePlan(res, 'journeys')
      return res.status(200).json({ journeys, access: ctx.access })
    }
    if (req.method === 'POST') {
      const b = (req.body || {}) as Record<string, unknown>
      const row = await createJourney(ctx.db, ctx.userId, ctx.actorId, b, String(b.lang || 'en'))
      return res.status(201).json({ id: row.id })
    }
    res.setHeader('Allow', 'GET, POST')
    return res.status(405).json({ error: 'Method not allowed' })
  } catch (e) { return sendError(res, e) }
}
