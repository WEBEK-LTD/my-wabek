import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { accountPeople, bodyOf, govFail, isUuid, requireGov } from '@/lib/governance/server'
import { isScopeLevel } from '@/lib/governance/scope-logic'
import { forgetScopes } from '@/lib/governance/scope'
import { audit } from '@/lib/governance/audit'

// PUT /api/governance/record-access/member { member_id, scope: all|team|own|null (null = role default) }
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const c = await requireGov(req, res, { feature: 'allow_record_scopes', adminOnly: true, methods: ['PUT'] })
  if (!c) return
  const b = bodyOf(req)
  if (!isUuid(b.member_id)) return res.status(400).json({ error: 'Invalid member', code: 'invalid_member' })
  if (b.scope !== null && !isScopeLevel(b.scope)) return res.status(400).json({ error: 'Invalid scope', code: 'invalid_scope' })
  try {
    const people = await accountPeople(c.ownerId)
    const m = people.find(p => p.id === b.member_id && p.role !== 'owner')
    if (!m) return res.status(404).json({ error: 'Member not found', code: 'not_found' })
    const db = supabaseAdmin()
    const { error } = b.scope === null
      ? await db.from('governance_member_scopes').delete().eq('user_id', c.ownerId).eq('member_id', b.member_id)
      : await db.from('governance_member_scopes').upsert({ user_id: c.ownerId, member_id: b.member_id, scope: b.scope, updated_at: new Date().toISOString() }, { onConflict: 'user_id,member_id' })
    if (error) return govFail(res, 'record-access.member', error)
    forgetScopes(c.ownerId)
    await audit(req, c.user, { action: 'update', entity_type: 'permissions', entity_id: m.id, summary: `${m.email}: record access ${b.scope ?? 'default'}`, after: { scope: b.scope } })
    return res.status(200).json({ ok: true })
  } catch (e) {
    return govFail(res, 'record-access.member', e)
  }
}
