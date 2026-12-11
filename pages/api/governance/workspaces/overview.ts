import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAuth } from '@/lib/auth'
import { govFail } from '@/lib/governance/server'
import { agencyOverview, homeAccountId } from '@/lib/governance/workspaces'
import { govPlanOf } from '@/lib/governance/audit'

// GET /api/governance/workspaces/overview → { clients: [{ id, name, email, role, contacts, open_deals, open_tickets, messages_30d }] }
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const user = await requireAuth(req, res)
  if (!user) return
  const home = homeAccountId(user)
  if (!home) return res.status(403).json({ error: 'Only account owners use agency mode', code: 'owner_only' })
  try {
    if (!(await govPlanOf(home)).allow_agency_mode) return res.status(403).json({ error: 'Your plan does not include agency mode', code: 'plan_feature', feature: 'allow_agency_mode', upgrade_required: true })
    return res.status(200).json({ clients: await agencyOverview(home) })
  } catch (e) {
    return govFail(res, 'workspaces.overview', e)
  }
}
