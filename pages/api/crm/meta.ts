import { withCrm } from '@/lib/crm/api'
import { listCrmMembers } from '@/lib/crm/deals'
import { getCrmLimits, getCrmUsage } from '@/lib/crm/plan'

// GET → { limits, usage, members } for the CRM pages (plan limits, deal owners).
export default withCrm(['GET'], async (_req, res, { ownerId }) => {
  const [limits, usage, members] = await Promise.all([getCrmLimits(ownerId), getCrmUsage(ownerId), listCrmMembers(ownerId)])
  res.status(200).json({ limits, usage, members })
})
