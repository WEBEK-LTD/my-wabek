import { withIbApi } from '@/lib/insights/v1'
import { listBranches } from '@/lib/crm-branches/server'

// GET /api/v1/crm/branches (crm:read) → { branches: [{ id, name, code, region, address, hours, timezone, phone, instance_id, is_active }] }
export default withIbApi('b2b', 'allow_branches', ['GET'], async (_req, res, ctx) => {
  const list = await listBranches(ctx.db, ctx.ownerId, null)
  return res.status(200).json({
    branches: list.map(b => ({ id: b.id, name: b.name, code: b.code, region: b.region, address: b.address, hours: b.hours, timezone: b.timezone, phone: b.phone, instance_id: b.instance_id, is_active: b.is_active })),
  })
})
