import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { accountPeople, bodyOf, govFail, requireGov } from '@/lib/governance/server'
import { loadGov, saveGov, publicSettings } from '@/lib/governance/settings'
import { isScopeLevel } from '@/lib/governance/scope-logic'
import { forgetScopes } from '@/lib/governance/scope'
import { auditChange } from '@/lib/governance/audit'
import { activePeople } from '@/lib/team-people'

/**
 * GET /api/governance/record-access → { settings, members: [{ id, name, email, role, scope }], teams: [...] }
 * PUT /api/governance/record-access { record_scopes_enabled?, default_scope_agent?, default_scope_viewer? }
 * Owner / team admin; plan allow_record_scopes (Pro).
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const c = await requireGov(req, res, { feature: 'allow_record_scopes', adminOnly: true, methods: ['GET', 'PUT'] })
  if (!c) return
  const db = supabaseAdmin()
  try {
    if (req.method === 'PUT') {
      const b = bodyOf(req)
      const patch: Record<string, unknown> = {}
      if (typeof b.record_scopes_enabled === 'boolean') patch.record_scopes_enabled = b.record_scopes_enabled
      for (const k of ['default_scope_agent', 'default_scope_viewer'] as const) {
        if (b[k] === undefined) continue
        if (!isScopeLevel(b[k])) return res.status(400).json({ error: `Invalid ${k}`, code: 'invalid_scope' })
        patch[k] = b[k]
      }
      if (!Object.keys(patch).length) return res.status(400).json({ error: 'Nothing to update' })
      const before = (await loadGov(c.ownerId, { fresh: true })).raw
      const saved = await saveGov(c.ownerId, patch)
      forgetScopes(c.ownerId)
      await auditChange(req, c.user, 'settings', 'record_access', before as unknown as Record<string, unknown>, patch, { summary: 'record access' })
      return res.status(200).json({ settings: publicSettings(saved) })
    }
    const [{ raw }, people, active, scopes, teams] = await Promise.all([
      loadGov(c.ownerId, { fresh: true }),
      accountPeople(c.ownerId),
      activePeople(db, c.ownerId),
      db.from('governance_member_scopes').select('member_id, scope').eq('user_id', c.ownerId),
      db.from('governance_teams').select('id, name, lead_id, created_at, governance_team_members(member_id)').eq('user_id', c.ownerId).order('created_at'),
    ])
    if (scopes.error) return govFail(res, 'record-access.scopes', scopes.error)
    if (teams.error) return govFail(res, 'record-access.teams', teams.error)
    const byMember = new Map((scopes.data || []).map(r => [r.member_id as string, r.scope as string]))
    return res.status(200).json({
      settings: { record_scopes_enabled: raw.record_scopes_enabled, default_scope_agent: raw.default_scope_agent, default_scope_viewer: raw.default_scope_viewer },
      members: people.filter(p => p.role !== 'owner').map(p => ({ ...p, scope: byMember.get(p.id) || null })),
      teams: ((teams.data || []) as { id: string; name: string; lead_id: string | null; created_at: string; governance_team_members: { member_id: string }[] | null }[])
        .map(t => ({
          id: t.id, name: t.name, lead_id: t.lead_id && active.has(t.lead_id) ? t.lead_id : null, created_at: t.created_at,
          member_ids: (t.governance_team_members || []).map(m => m.member_id).filter(id => active.has(id)),
        })),
    })
  } catch (e) {
    return govFail(res, 'record-access', e)
  }
}
