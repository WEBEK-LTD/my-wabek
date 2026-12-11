import type { NextApiRequest, NextApiResponse } from 'next'
import { requireJourneys, sendError, isUuid } from '@/lib/journeys/server'
import { pageAnalytics } from '@/lib/journeys/landing'

/** GET /api/landing-pages/:id/analytics?days=7|30|90 — views, clicks, leads per day, top blocks, sources. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return res.status(405).json({ error: 'Method not allowed' }) }
  const ctx = await requireJourneys(req, res, 'landing')
  if (!ctx) return
  const id = String(req.query.id || '')
  if (!isUuid(id)) return res.status(404).json({ error: 'Page not found', code: 'not_found' })
  const d = parseInt(String(req.query.days || '30'), 10)
  try {
    return res.status(200).json(await pageAnalytics(ctx.db, ctx.userId, id, [7, 30, 90].includes(d) ? d : 30))
  } catch (e) { return sendError(res, e) }
}
