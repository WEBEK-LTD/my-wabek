import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { bodyOf, govFail, isUuid, requireGov } from '@/lib/governance/server'
import { TeamError, cleanTeamInput, saveTeam } from '@/lib/governance/teams'
import { forgetScopes } from '@/lib/governance/scope'
import { audit } from '@/lib/governance/audit'

// PUT    /api/governance/record-access/teams/:id { name?, lead_id?, member_ids? }
// DELETE /api/governance/record-access/teams/:id
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const c = await requireGov(req, res, { feature: 'allow_record_scopes', adminOnly: true, methods: ['PUT', 'DELETE'] })
  if (!c) return
  const id = req.query.id
  if (!isUuid(id)) return res.status(404).json({ error: 'Team not found', code: 'not_found' })
  try {
    if (req.method === 'DELETE') {
      const { data, error } = await supabaseAdmin().from('governance_teams').delete().eq('id', id).eq('user_id', c.ownerId).select('id, name')
      if (error) return govFail(res, 'teams.delete', error)
      if (!data?.length) return res.status(404).json({ error: 'Team not found', code: 'not_found' })
      forgetScopes(c.ownerId)
      await audit(req, c.user, { action: 'delete', entity_type: 'team', entity_id: id, summary: (data[0] as { name: string }).name })
      return res.status(200).json({ ok: true })
    }
    const input = await cleanTeamInput(c.ownerId, bodyOf(req), true)
    await saveTeam(c.ownerId, id, input)
    await audit(req, c.user, { action: 'update', entity_type: 'team', entity_id: id, summary: input.name || null, after: input })
    return res.status(200).json({ ok: true })
  } catch (e) {
    if (e instanceof TeamError) return res.status(e.status).json({ error: e.message, code: e.code })
    return govFail(res, 'teams.update', e)
  }
}
