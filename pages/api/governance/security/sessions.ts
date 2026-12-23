import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAuth } from '@/lib/auth'
import { accountPeople, bodyOf, govFail, isUuid } from '@/lib/governance/server'
import { listSessions, revokeSessions } from '@/lib/governance/sessions'
import { forgetPushTokens } from '@/lib/push-tokens'
import { audit, govPlanOf } from '@/lib/governance/audit'

/**
 * GET    /api/governance/security/sessions → { mine: [...], team: [...] | null, current }
 *        Everyone sees and ends their own sessions. The owner / a team admin
 *        on a plan with login security also sees the team's sessions.
 * DELETE /api/governance/security/sessions { id } | { all_others: true } | { member_id }
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'DELETE') return res.status(405).json({ error: 'Method not allowed' })
  const user = await requireAuth(req, res)
  if (!user) return
  const me = user.ws ? user.actualUserId! : user.actualUserId || user.userId
  const manager = !user.ws && (!user.actualUserId || user.memberRole === 'admin')
  try {
    const teamView = manager && (await govPlanOf(user.userId)).allow_login_security
    if (req.method === 'GET') {
      const mine = await listSessions({ userId: me })
      let team = null
      if (teamView) {
        const people = await accountPeople(user.userId)
        const rows = await listSessions({ accountId: user.userId }, 500)
        const byId = new Map(people.map(p => [p.id, p]))
        team = rows.filter(r => r.user_id !== me).map(r => ({ ...r, person: byId.get(r.user_id) || null }))
      }
      return res.status(200).json({ mine, team, current: user.sid || null })
    }
    const b = bodyOf(req)
    if (isUuid(b.id)) {
      // Own session, or (manager) any session of the account.
      let n = await revokeSessions({ ids: [b.id], userId: me, by: me })
      if (!n && teamView) n = await revokeSessions({ ids: [b.id], accountId: user.userId, by: me })
      if (!n) return res.status(404).json({ error: 'Session not found', code: 'not_found' })
      await audit(req, user, { action: 'revoke', entity_type: 'session', entity_id: b.id })
      return res.status(200).json({ ok: true, revoked: n })
    }
    if (b.all_others === true) {
      const n = await revokeSessions({ userId: me, exceptId: user.sid || null, by: me })
      await forgetPushTokens({ personId: me, unlinked: true })
      await audit(req, user, { action: 'revoke', entity_type: 'session', summary: `all other sessions (${n})` })
      return res.status(200).json({ ok: true, revoked: n })
    }
    if (isUuid(b.member_id) && teamView) {
      const people = await accountPeople(user.userId)
      const p = people.find(x => x.id === b.member_id && x.role !== 'owner')
      if (!p) return res.status(404).json({ error: 'Member not found', code: 'not_found' })
      const n = await revokeSessions({ userId: p.id, accountId: user.userId, by: me })
      await forgetPushTokens({ personId: p.id, unlinked: true })
      await audit(req, user, { action: 'revoke', entity_type: 'session', entity_id: p.id, summary: `${p.email}: all sessions (${n})` })
      return res.status(200).json({ ok: true, revoked: n })
    }
    return res.status(400).json({ error: 'Nothing to revoke' })
  } catch (e) {
    return govFail(res, 'sessions', e)
  }
}
