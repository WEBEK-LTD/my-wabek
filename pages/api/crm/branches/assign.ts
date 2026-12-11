import type { NextApiRequest, NextApiResponse } from 'next'
import { requireArea, ibDbError, bodyOf, isUuid, uuidList } from '@/lib/insights/server'
import { assignBranch, branchErrorStatus } from '@/lib/crm-branches/server'
import { isBranchEntity } from '@/lib/crm-branches/core'
import { branchScope } from '@/lib/crm-branches/scope'

/**
 * POST /api/crm/branches/assign { entity: 'contacts'|'deals'|'orders'|'cod_orders'|'appointments', ids: [] (≤ 500), branch_id: uuid|null }
 * → { changed }. Members assigned to branches can only tag rows with their own branches.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireArea(req, res, 'b2b', { feature: 'allow_branches', methods: ['POST'] })
  if (!ctx) return
  const b = bodyOf(req)
  if (!isBranchEntity(b.entity)) return res.status(400).json({ error: 'Unknown entity', code: 'invalid_entity' })
  const ids = uuidList(b.ids, 500)
  if (!ids.length) return res.status(400).json({ error: 'ids required', code: 'no_ids' })
  const branchId = b.branch_id === null || b.branch_id === '' ? null : isUuid(b.branch_id) ? b.branch_id : undefined
  if (branchId === undefined) return res.status(400).json({ error: 'branch_id must be a branch id or null', code: 'invalid_branch' })
  try {
    const scope = await branchScope(ctx.db, ctx.ownerId, ctx.user)
    if (scope && (!branchId || !scope.includes(branchId))) return res.status(403).json({ error: 'You can only use your own branches.', code: 'member_forbidden' })
    return res.status(200).json({ changed: await assignBranch(ctx.db, ctx.ownerId, b.entity, ids, branchId) })
  } catch (e) {
    const m = branchErrorStatus(e)
    if (m) return res.status(m.status).json(m.body)
    return ibDbError(res, e, 'branch assign')
  }
}
