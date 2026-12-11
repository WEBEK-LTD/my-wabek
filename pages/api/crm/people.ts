import type { NextApiRequest, NextApiResponse } from 'next'
import { accountPeople, crmDbError, requireCrm } from '@/lib/crm/server'

/**
 * GET /api/crm/people → { people: [{ id, name, email, avatar_url, role }], me }
 * The account owner and its active team members: task assignees, contact
 * owners and @mention targets.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireCrm(req, res)
  if (!ctx) return
  try {
    const people = await accountPeople(ctx.db, ctx.ownerId)
    res.setHeader('Cache-Control', 'private, max-age=30')
    return res.status(200).json({ people, me: ctx.actorId, plan: ctx.plan })
  } catch (e) {
    return crmDbError(res, e, 'people')
  }
}
