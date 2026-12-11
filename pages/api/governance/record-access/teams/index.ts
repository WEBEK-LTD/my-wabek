import type { NextApiRequest, NextApiResponse } from 'next'
import { bodyOf, govFail, requireGov } from '@/lib/governance/server'
import { TeamError, cleanTeamInput, saveTeam } from '@/lib/governance/teams'
import { audit } from '@/lib/governance/audit'

// POST /api/governance/record-access/teams { name, lead_id?, member_ids? } → { id }
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const c = await requireGov(req, res, { feature: 'allow_record_scopes', adminOnly: true, methods: ['POST'] })
  if (!c) return
  try {
    const input = await cleanTeamInput(c.ownerId, bodyOf(req), false)
    const id = await saveTeam(c.ownerId, null, input)
    await audit(req, c.user, { action: 'create', entity_type: 'team', entity_id: id, summary: input.name, after: input })
    return res.status(201).json({ id })
  } catch (e) {
    if (e instanceof TeamError) return res.status(e.status).json({ error: e.message, code: e.code })
    return govFail(res, 'teams.create', e)
  }
}
