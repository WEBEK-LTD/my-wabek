import { withIbApi } from '@/lib/insights/v1'
import { isUuid, uuidList } from '@/lib/insights/server'
import { assignBranch, branchErrorStatus } from '@/lib/crm-branches/server'
import { isBranchEntity } from '@/lib/crm-branches/core'
import { apiRecordAccess } from '@/lib/governance/scope'

// POST /api/v1/crm/branches/assign (crm:write) { entity: contacts|deals|orders|cod_orders|appointments, ids: [] (≤ 500), branch_id: uuid|null } → { changed }
export default withIbApi('b2b', 'allow_branches', ['POST'], async (_req, res, ctx) => {
  if (!isBranchEntity(ctx.body.entity)) return res.status(400).json({ error: 'Unknown entity', code: 'validation_error' })
  const ids = uuidList(ctx.body.ids, 500)
  if (!ids.length) return res.status(400).json({ error: 'ids required', code: 'validation_error' })
  const b = ctx.body.branch_id
  if (b !== null && !isUuid(b)) return res.status(400).json({ error: 'branch_id must be a branch id or null', code: 'validation_error' })
  try { return res.status(200).json({ changed: await assignBranch(ctx.db, ctx.ownerId, ctx.body.entity, ids, b as string | null, await apiRecordAccess(ctx.auth)) }) } catch (e) {
    const m = branchErrorStatus(e); if (m) return res.status(m.status).json(m.body); throw e
  }
})
