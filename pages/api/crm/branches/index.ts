import type { NextApiRequest, NextApiResponse } from 'next'
import { requireArea, ibDbError, bodyOf } from '@/lib/insights/server'
import { autotagBranches, branchErrorStatus, createBranch, listBranches } from '@/lib/crm-branches/server'
import { branchScope, managedBranches } from '@/lib/crm-branches/scope'

/**
 * GET  /api/crm/branches → { branches: [{ ...branch, members: [{ member_id, role }] }], scope: string[]|null, managed: string[]|null, max }
 *      (members assigned to branches only see their branches)
 * POST /api/crm/branches { name*, code?, region?, address?, hours?, timezone?, phone?, instance_id?, is_active? } → 201 { branch }
 *      owner / team admins only.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireArea(req, res, 'b2b', { feature: 'allow_branches', methods: ['GET', 'POST'] })
  if (!ctx) return
  try {
    if (req.method === 'GET') {
      const [scope, managed] = await Promise.all([branchScope(ctx.db, ctx.ownerId, ctx.user), managedBranches(ctx.db, ctx.ownerId, ctx.user)])
      return res.status(200).json({ branches: await listBranches(ctx.db, ctx.ownerId, scope), scope, managed, max: ctx.plan.limits.max_branches, is_admin: ctx.isAdmin })
    }
    if (!ctx.isAdmin) return res.status(403).json({ error: 'Only the account owner or a team admin can add branches.', code: 'member_forbidden' })
    const branch = await createBranch(ctx.db, ctx.ownerId, ctx.plan, bodyOf(req))
    if (branch?.instance_id) await autotagBranches(ctx.db, ctx.ownerId).catch(() => 0)
    return res.status(201).json({ branch })
  } catch (e) {
    const m = branchErrorStatus(e)
    if (m) return res.status(m.status).json(m.body)
    return ibDbError(res, e, 'branches')
  }
}
