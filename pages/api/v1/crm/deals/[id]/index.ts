import { withCrmApi } from '@/lib/crm/api-v1'
import { getDeal, updateDeal, deleteDeal, listDealActivities, serializeDeal } from '@/lib/crm/deals'
import { apiRecordAccess, recordVisible } from '@/lib/governance/scope'
import { auditChange, deleteFailed, governDelete, snapshotRecord } from '@/lib/governance/audit'

// GET    /api/v1/crm/deals/{id}   (crm:read)  → { deal, activities }
// PATCH  /api/v1/crm/deals/{id}   (crm:write) → { deal }   (PUT accepted too)
//        any deal field; stage_id moves it (deal.stage_changed); status won|lost|open (+ lost_reason) → deal.won / deal.lost
// DELETE /api/v1/crm/deals/{id}   (crm:write) → { success: true }
export default withCrmApi(['GET', 'PATCH', 'PUT', 'DELETE'], async (req, res, { ownerId, actorId, body, auth }) => {
  const id = String(req.query.id || '')
  const access = await apiRecordAccess(auth)
  if (!(await recordVisible(access, 'deal', id))) return res.status(404).json({ error: 'Deal not found', code: 'not_found' })
  if (req.method === 'GET') {
    const [deal, activities] = await Promise.all([getDeal(ownerId, id), listDealActivities(ownerId, id)])
    return res.status(200).json({ deal: serializeDeal(deal), activities: activities.map(({ actor, user_id: _u, ...a }) => ({ ...a, actor: actor ? { id: actor.id, name: actor.name } : null })) })
  }
  const actor = { userId: ownerId, actualUserId: auth.actualUserId || auth.createdBy || undefined, email: '' }
  if (req.method === 'DELETE') {
    if (!(await governDelete(req, actor, 'deal', id))) return deleteFailed(res) // recycle bin + audit (governance)
    await deleteDeal(ownerId, id)
    return res.status(200).json({ success: true })
  }
  const { before_id: _b, after_id: _a, ...fields } = body
  const before = await snapshotRecord(ownerId, 'deal', id)
  const deal = await updateDeal(ownerId, actorId, id, fields, access)
  await auditChange(req, actor, 'deal', id, before, deal as unknown as Record<string, unknown>)
  return res.status(200).json({ deal: serializeDeal(deal) })
})
