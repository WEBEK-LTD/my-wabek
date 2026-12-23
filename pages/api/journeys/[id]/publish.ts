import type { NextApiRequest, NextApiResponse } from 'next'
import { requireJourneys, sendError, isUuid } from '@/lib/journeys/server'
import { publishJourney } from '@/lib/journeys/store'

export const config = { maxDuration: 26 }

/** POST /api/journeys/:id/publish { note? } — the draft becomes version n+1; running enrolments stay on theirs. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ error: 'Method not allowed' }) }
  const ctx = await requireJourneys(req, res, 'journeys', { write: true })
  if (!ctx) return
  const id = String(req.query.id || '')
  if (!isUuid(id)) return res.status(404).json({ error: 'Journey not found', code: 'not_found' })
  try {
    return res.status(200).json(await publishJourney(ctx.db, ctx.userId, ctx.actorId, id, ctx.access, (req.body || {}).note))
  } catch (e) { return sendError(res, e) }
}
