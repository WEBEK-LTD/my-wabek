// Public API — one challenge with its live (or final) leaderboard (#121).
//   GET /api/v1/field/challenges/:id   (crm:read)
import type { NextApiRequest, NextApiResponse } from 'next'
import { requireFieldApi } from '@/lib/field-team/v1'
import { leaderboard, type ChallengeRow } from '@/lib/field-team/challenges'
import { phaseOf } from '@/lib/field-team/core/challenges'
import { HttpError, accountPeople, check, isUuid, sendError } from '@/lib/field-team/server'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'OPTIONS') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireFieldApi(req, res, 'challenges')
  if (!ctx) return
  try {
    const id = String(req.query.id || '')
    if (!isUuid(id)) throw new HttpError(404, 'not_found', 'Challenge not found')
    const c = check(await ctx.db.from('team_challenges').select('*').eq('id', id).eq('user_id', ctx.ownerId).maybeSingle()) as ChallengeRow | null
    if (!c) throw new HttpError(404, 'not_found', 'Challenge not found')
    const lb = await leaderboard(ctx.db, c, await accountPeople(ctx.db, ctx.ownerId), null)
    const { results: _r, leader_key: _l, computed_at: _c, ...rest } = c
    return res.status(200).json({ challenge: { ...rest, phase: phaseOf(c) }, leaderboard: lb.rows.map(({ avatar_url: _a, ...r }) => r), computed_at: lb.computed_at })
  } catch (e) {
    return sendError(res, e, 'v1/field/challenges')
  }
}
