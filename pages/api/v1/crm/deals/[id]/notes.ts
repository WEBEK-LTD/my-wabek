import { withCrmApi } from '@/lib/crm/api-v1'
import { addDealNote } from '@/lib/crm/deals'
import { apiOutOfScope } from '@/lib/governance/scope'

// POST /api/v1/crm/deals/{id}/notes   (crm:write)  { body } → 201 { note }
export default withCrmApi(['POST'], async (req, res, { ownerId, actorId, body, auth }) => {
  if (await apiOutOfScope(auth, 'deal', String(req.query.id || ''))) return res.status(404).json({ error: 'Deal not found', code: 'not_found' })
  const a = await addDealNote(ownerId, actorId, String(req.query.id || ''), body.body)
  return res.status(201).json({ note: { id: a.id, deal_id: a.deal_id, body: a.body, created_at: a.created_at } })
})
