import type { NextApiRequest, NextApiResponse } from 'next'
import { allow, accountTz, getSettings, moneyFor, people, requireReports, sendError } from '@/lib/reports/server'
import { goalActuals, type GoalRow } from '@/lib/reports/goals-server'
import { GOAL_METRICS, rank, type GoalMetric } from '@/lib/reports/core/goals'
import { qs, rangeFromQuery } from '@/lib/reports/api'

/** GET /api/reports/leaderboard?metric=revenue|deals_won|new_leads|messages_sent|conversations&preset|from&to */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allow(req, res, ['GET'])) return
  const ctx = await requireReports(req, res, 'goals')
  if (!ctx) return
  try {
    const metric = ((GOAL_METRICS as readonly string[]).includes(qs(req, 'metric')) ? qs(req, 'metric') : 'revenue') as GoalMetric
    const tz = await accountTz(ctx.db, ctx.ownerId)
    const range = rangeFromQuery(req, tz, 366)
    const settings = await getSettings(ctx.db, ctx.ownerId)
    const [money, team] = await Promise.all([moneyFor(ctx.db, ctx.ownerId, settings), people(ctx.db, ctx.ownerId)])
    const active = team.filter(p => p.active)
    // One virtual member goal per person over the range → their actual value.
    const virtual: GoalRow[] = active.map(p => ({
      id: p.id, user_id: ctx.ownerId, name: null, scope: 'member', member_id: p.id, metric, period: 'custom',
      period_start: range.from, period_end: range.to, target: 1, currency: null, created_at: '',
    }))
    const actual = await goalActuals(ctx.db, ctx.ownerId, virtual, tz, money.conv)
    const rows = rank(active.map(p => ({ member_id: p.id, name: p.name, role: p.role, value: actual.get(p.id) || 0 })), r => r.value)
    return res.status(200).json({ metric, range, currency: money.currency, rows, me: ctx.personId })
  } catch (e) { return sendError(res, e) }
}
