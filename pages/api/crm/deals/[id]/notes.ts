import { withCrm, bodyOf } from '@/lib/crm/api'
import { addDealNote } from '@/lib/crm/deals'

// POST { body } → { activity } (a note on the deal's timeline)
export default withCrm(['POST'], async (req, res, { ownerId, actorId }) => {
  const activity = await addDealNote(ownerId, actorId, String(req.query.id || ''), bodyOf(req).body)
  return res.status(201).json({ activity })
})
