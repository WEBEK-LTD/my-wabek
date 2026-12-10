// Shared wrapper for the dashboard CRM API (pages/api/crm/*). Server-side only.
//   - session auth + team permission section 'crm' (view = GET, edit = writes)
//   - plan gate allow_crm (lib/crm/plan.ts)
//   - CrmError → JSON { error, code, ... } (lib/crm/deals.ts sendCrmError)
import type { NextApiRequest, NextApiResponse } from 'next'
import { requireMemberAccess, type JWTPayload } from '@/lib/auth'
import { assertCrmEnabled, sendCrmError } from './deals'

export interface CrmCtx {
  /** Account owner id (all rows are scoped to it). */
  ownerId: string
  /** Who acts (team member's own id, or the owner's). */
  actorId: string
  user: JWTPayload
}

export function withCrm(methods: string[], fn: (req: NextApiRequest, res: NextApiResponse, ctx: CrmCtx) => Promise<unknown>) {
  return async function handler(req: NextApiRequest, res: NextApiResponse) {
    if (!methods.includes(String(req.method))) {
      res.setHeader('Allow', methods.join(', '))
      return res.status(405).json({ error: 'Method not allowed' })
    }
    const user = await requireMemberAccess(req, res, 'crm')
    if (!user) return
    try {
      await assertCrmEnabled(user.userId)
      await fn(req, res, { ownerId: user.userId, actorId: user.actualUserId || user.userId, user })
    } catch (err) {
      sendCrmError(res, err)
    }
  }
}

export const bodyOf = (req: NextApiRequest): Record<string, unknown> =>
  req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body as Record<string, unknown> : {}
