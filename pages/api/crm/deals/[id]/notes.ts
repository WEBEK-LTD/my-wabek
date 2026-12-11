import { withCrm, bodyOf } from '@/lib/crm/api'
import { addDealNote } from '@/lib/crm/deals'
import { outOfScope } from '@/lib/governance/scope'

// POST { body } → { activity } (a note on the deal's timeline)
export default withCrm(['POST'], async (req, res, { ownerId, actorId, user }) => {
  if (await outOfScope(user, 'deal', String(req.query.id || ''))) return res.status(404).json({ error: 'Deal not found', code: 'not_found' })
  const activity = await addDealNote(ownerId, actorId, String(req.query.id || ''), bodyOf(req).body)
  return res.status(201).json({ activity })
})
