import { withCrmApi } from '@/lib/crm/api-v1'
import { addDealNote } from '@/lib/crm/deals'

// POST /api/v1/crm/deals/{id}/notes   (crm:write)  { body } → 201 { note }
export default withCrmApi(['POST'], async (req, res, { ownerId, actorId, body }) => {
  const a = await addDealNote(ownerId, actorId, String(req.query.id || ''), body.body)
  return res.status(201).json({ note: { id: a.id, deal_id: a.deal_id, body: a.body, created_at: a.created_at } })
})
