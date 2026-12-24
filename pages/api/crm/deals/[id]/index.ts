import { withCrm, bodyOf } from '@/lib/crm/api'
import { getDeal, updateDeal, deleteDeal, listDealActivities } from '@/lib/crm/deals'
import { recordAccess, recordVisible } from '@/lib/governance/scope'
import { auditChange, deleteFailed, governDelete, snapshotRecord } from '@/lib/governance/audit'

// GET    → { deal, activities }
// PUT    any deal field, plus: stage_id (+ before_id / after_id = neighbours in the column),
//        status: open | won | lost, lost_reason → { deal }
// DELETE → { success }
export default withCrm(['GET', 'PUT', 'PATCH', 'DELETE'], async (req, res, { ownerId, actorId, user }) => {
  const id = String(req.query.id || '')
  const access = await recordAccess(user)
  if (!(await recordVisible(access, 'deal', id))) return res.status(404).json({ error: 'Deal not found', code: 'not_found' })
  if (req.method === 'GET') {
    const [deal, activities] = await Promise.all([getDeal(ownerId, id), listDealActivities(ownerId, id)])
    return res.status(200).json({ deal, activities })
  }
  if (req.method === 'DELETE') {
    if (!(await governDelete(req, user, 'deal', id))) return deleteFailed(res) // recycle bin + audit (governance)
    await deleteDeal(ownerId, id)
    return res.status(200).json({ success: true })
  }
  const before = await snapshotRecord(ownerId, 'deal', id)
  const deal = await updateDeal(ownerId, actorId, id, bodyOf(req), access)
  await auditChange(req, user, 'deal', id, before, deal as unknown as Record<string, unknown>)
  return res.status(200).json({ deal })
})
