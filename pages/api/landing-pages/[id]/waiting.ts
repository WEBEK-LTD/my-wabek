import type { NextApiRequest, NextApiResponse } from 'next'
import { requireJourneys, sendError, isUuid } from '@/lib/journeys/server'
import { addWaitingLeads, deleteWaitingLead, getPage, waitingLeads } from '@/lib/journeys/landing'
import { recordAccess } from '@/lib/governance/scope'

export const config = { maxDuration: 26 }

/**
 * Leads that came while the plan had no room for another contact.
 *
 * GET    /api/landing-pages/:id/waiting            → { leads (newest 100), total }
 * POST   /api/landing-pages/:id/waiting            adds them to the contacts → { added, left, full }
 * DELETE /api/landing-pages/:id/waiting?lead=<id>
 *
 * A member who sees only their own customers gets the number, not the people.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireJourneys(req, res, 'landing', { write: req.method !== 'GET' })
  if (!ctx) return
  const id = String(req.query.id || '')
  if (!isUuid(id)) return res.status(404).json({ error: 'Page not found', code: 'not_found' })
  const { db, userId } = ctx
  try {
    await getPage(db, userId, id)
    if (req.method === 'POST') return res.status(200).json(await addWaitingLeads(db, userId, id))
    const access = await recordAccess(ctx.user)
    if (req.method === 'GET') {
      const w = await waitingLeads(db, userId, id)
      return res.status(200).json(access.limited ? { ...w, leads: [] } : w)
    }
    if (req.method === 'DELETE') {
      const lead = String(req.query.lead || '')
      if (!isUuid(lead) || access.limited) return res.status(404).json({ error: 'Lead not found', code: 'not_found' })
      await deleteWaitingLead(db, userId, id, lead)
      return res.status(200).json({ ok: true })
    }
    res.setHeader('Allow', 'GET, POST, DELETE')
    return res.status(405).json({ error: 'Method not allowed' })
  } catch (e) { return sendError(res, e) }
}
