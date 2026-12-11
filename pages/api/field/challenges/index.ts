// GET  /api/field/challenges → challenges (live / upcoming / ended), my badges, pending rewards, people, plan usage
// POST /api/field/challenges { name, metric, mode, starts_at, ends_at, target?, currency?, participants?, teams?, prizes?, notify? } (managers)
import type { NextApiRequest, NextApiResponse } from 'next'
import { notifyStarted, parseChallengeInput, type ChallengeRow } from '@/lib/field-team/challenges'
import { phaseOf } from '@/lib/field-team/core/challenges'
import { HttpError, accountPeople, body, check, planLimitError, requireField, sendError, underLimit } from '@/lib/field-team/server'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireField(req, res, 'challenges')
  if (!ctx) return
  const { db, ownerId } = ctx
  try {
    if (req.method === 'GET') {
      const [list, people, badges, rewards] = await Promise.all([
        db.from('team_challenges').select('id, name, description, metric, mode, starts_at, ends_at, target, currency, participants, teams, prizes, status, notify, ended_at, created_at').eq('user_id', ownerId).order('ends_at', { ascending: false }).limit(200),
        accountPeople(db, ownerId),
        db.from('member_badges').select('member_id, badge, challenge_id, created_at').eq('user_id', ownerId).order('created_at', { ascending: false }).limit(1000),
        db.from('challenge_rewards').select('id, challenge_id, member_id, team_name, rank, score, prize, status, decided_at, created_at').eq('user_id', ownerId).order('created_at', { ascending: false }).limit(500),
      ])
      const rows = (check(list) || []) as ChallengeRow[]
      return res.status(200).json({
        challenges: rows.map(c => ({ ...c, phase: phaseOf(c) })), people, badges: badges.data || [], rewards: rewards.data || [],
        me: ctx.actorId, is_manager: ctx.isManager,
        plan: { limit: ctx.access.limits.challenges, active: rows.filter(c => c.status === 'active').length },
      })
    }
    if (req.method === 'POST') {
      if (!ctx.isManager) throw new HttpError(403, 'manager_only', 'Only the owner or an admin can create challenges')
      const { count } = await db.from('team_challenges').select('id', { count: 'exact', head: true }).eq('user_id', ownerId).eq('status', 'active')
      if (!underLimit(ctx.access.limits.challenges, count || 0)) return res.status(403).json(planLimitError('challenges', ctx.access.limits.challenges))
      const people = await accountPeople(db, ownerId)
      const input = parseChallengeInput(body(req), people, false)
      const row = check(await db.from('team_challenges').insert({ ...input, user_id: ownerId, status: 'active', created_by: ctx.actorId }).select('*').single()) as ChallengeRow
      if (phaseOf(row) !== 'ended') await notifyStarted(db, row).catch(e => console.error('[challenges] notify failed:', (e as Error)?.message))
      return res.status(201).json({ challenge: { ...row, phase: phaseOf(row) } })
    }
    return res.status(405).json({ error: 'Method not allowed' })
  } catch (e) {
    return sendError(res, e, 'field/challenges')
  }
}
