import { withCrm, bodyOf } from '@/lib/crm/api'
import { getDeal, updateDeal, deleteDeal, listDealActivities } from '@/lib/crm/deals'

// GET    → { deal, activities }
// PUT    any deal field, plus: stage_id (+ before_id / after_id = neighbours in the column),
//        status: open | won | lost, lost_reason → { deal }
// DELETE → { success }
export default withCrm(['GET', 'PUT', 'PATCH', 'DELETE'], async (req, res, { ownerId, actorId }) => {
  const id = String(req.query.id || '')
  if (req.method === 'GET') {
    const [deal, activities] = await Promise.all([getDeal(ownerId, id), listDealActivities(ownerId, id)])
    return res.status(200).json({ deal, activities })
  }
  if (req.method === 'DELETE') {
    await deleteDeal(ownerId, id)
    return res.status(200).json({ success: true })
  }
  return res.status(200).json({ deal: await updateDeal(ownerId, actorId, id, bodyOf(req)) })
})
