// GET    /api/field/challenges/:id → challenge + live (or final) leaderboard + rewards
// PATCH  /api/field/challenges/:id { …fields, status?: 'cancelled' } (managers; metric / mode fixed once started)
// DELETE /api/field/challenges/:id (managers)
import type { NextApiRequest, NextApiResponse } from 'next'
import { leaderboard, parseChallengeInput, type ChallengeRow } from '@/lib/field-team/challenges'
import { phaseOf } from '@/lib/field-team/core/challenges'
import { HttpError, accountPeople, body, check, isUuid, requireField, sendError } from '@/lib/field-team/server'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireField(req, res, 'challenges')
  if (!ctx) return
  const { db, ownerId } = ctx
  const id = String(req.query.id || '')
  try {
    if (!isUuid(id)) throw new HttpError(404, 'not_found', 'Challenge not found')
    const c = check(await db.from('team_challenges').select('*').eq('id', id).eq('user_id', ownerId).maybeSingle()) as ChallengeRow | null
    if (!c) throw new HttpError(404, 'not_found', 'Challenge not found')
    const people = await accountPeople(db, ownerId)
    if (req.method === 'GET') {
      const [lb, rewards] = await Promise.all([
        leaderboard(db, c, people, ctx.actorId),
        db.from('challenge_rewards').select('id, member_id, team_name, rank, score, prize, status, decided_by, decided_at, note, created_at').eq('challenge_id', id).eq('user_id', ownerId).order('rank'),
      ])
      const { results: _r, ...rest } = c
      return res.status(200).json({ challenge: { ...rest, phase: phaseOf(c) }, leaderboard: lb, rewards: rewards.data || [], people, is_manager: ctx.isManager })
    }
    if (!ctx.isManager) throw new HttpError(403, 'manager_only', 'Only the owner or an admin can change challenges')
    if (req.method === 'DELETE') {
      check(await db.from('team_challenges').delete().eq('id', id).eq('user_id', ownerId))
      return res.status(200).json({ ok: true })
    }
    if (req.method !== 'PATCH') return res.status(405).json({ error: 'Method not allowed' })
    const b = body(req)
    if (c.status !== 'active') throw new HttpError(409, 'challenge_closed', 'This challenge has ended')
    if (b.status === 'cancelled') {
      const row = check(await db.from('team_challenges').update({ status: 'cancelled', ended_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('id', id).select('*').single()) as ChallengeRow
      return res.status(200).json({ challenge: { ...row, phase: phaseOf(row) } })
    }
    const started = phaseOf(c) !== 'upcoming'
    if (started) { delete b.metric; delete b.mode; delete b.starts_at }
    const patch = parseChallengeInput({ ...b, starts_at: b.starts_at ?? c.starts_at, ends_at: b.ends_at ?? c.ends_at, mode: b.mode ?? c.mode }, people, true)
    const row = check(await db.from('team_challenges').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id).select('*').single()) as ChallengeRow
    return res.status(200).json({ challenge: { ...row, phase: phaseOf(row) } })
  } catch (e) {
    return sendError(res, e, 'field/challenges')
  }
}
