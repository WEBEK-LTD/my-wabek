import type { NextApiRequest, NextApiResponse } from 'next'
import { requireJourneys, sendError, isUuid } from '@/lib/journeys/server'
import { setJourneyStatus } from '@/lib/journeys/store'

export const config = { maxDuration: 26 }

/** POST /api/journeys/:id/status { status: 'active' | 'paused' | 'archived' } */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ error: 'Method not allowed' }) }
  const ctx = await requireJourneys(req, res, 'journeys', { write: true, lapsed: ['paused', 'archived'].includes(String((req.body || {}).status)) })
  if (!ctx) return
  const id = String(req.query.id || '')
  if (!isUuid(id)) return res.status(404).json({ error: 'Journey not found', code: 'not_found' })
  try {
    return res.status(200).json(await setJourneyStatus(ctx.db, ctx.userId, id, (req.body || {}).status, ctx.access))
  } catch (e) { return sendError(res, e) }
}
