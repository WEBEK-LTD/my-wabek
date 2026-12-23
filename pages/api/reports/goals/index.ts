import type { NextApiRequest, NextApiResponse } from 'next'
import { allow, accountTz, check, getSettings, moneyFor, people, requireReports, sendError } from '@/lib/reports/server'
import { goalActuals, goalMoney, loadGoals } from '@/lib/reports/goals-server'
import { goalProgress, sanitizeGoal } from '@/lib/reports/core/goals'
import { localDay } from '@/lib/reports/core/dates'
import { qs } from '@/lib/reports/api'

/**
 * GET  /api/reports/goals?scope=current|past|all   goals with progress (actual, %, pace, projection)
 * POST /api/reports/goals  { scope, member_id?, metric, period, period_start?, period_end?, target, name? }
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allow(req, res, ['GET', 'POST'])) return
  const ctx = await requireReports(req, res, 'goals')
  if (!ctx) return
  try {
    const tz = await accountTz(ctx.db, ctx.ownerId)
    const today = localDay(Date.now(), tz)
    if (req.method === 'POST') {
      const g = sanitizeGoal((req.body || {}) as Record<string, unknown>, today)
      if (!g.ok) return res.status(400).json({ error: 'Invalid goal', code: g.error })
      if (g.goal.member_id && !(await people(ctx.db, ctx.ownerId)).some(p => p.id === g.goal.member_id)) return res.status(400).json({ error: 'Invalid goal', code: 'invalid_member' })
      const money = await moneyFor(ctx.db, ctx.ownerId)
      const row = check(await ctx.db.from('sales_goals').insert({
        user_id: ctx.ownerId, ...g.goal, currency: g.goal.metric === 'revenue' ? money.currency : null, created_by: ctx.personId,
      }).select('*').single())
      return res.status(201).json({ goal: row })
    }
    const which = qs(req, 'scope') || 'current'
    const all = await loadGoals(ctx.db, ctx.ownerId)
    const goals = all.filter(g => which === 'all' || (which === 'past' ? g.period_end < today : g.period_end >= today)).slice(0, 300)
    const settings = await getSettings(ctx.db, ctx.ownerId)
    const [money, team] = await Promise.all([moneyFor(ctx.db, ctx.ownerId, settings), people(ctx.db, ctx.ownerId)])
    const actual = await goalActuals(ctx.db, ctx.ownerId, goals, tz, money)
    const nameOf = new Map(team.map(p => [p.id, p.name]))
    return res.status(200).json({
      today, currency: money.currency,
      members: team.filter(p => p.active).map(p => ({ id: p.id, name: p.name })),
      goals: goals.map(g => {
        const m = goalMoney(g, money)
        return {
          // target and currency: what the progress is counted in; set_target and set_currency: as entered.
          ...g, target: m.target, currency: g.metric === 'revenue' ? m.currency : null, set_target: Number(g.target), set_currency: g.currency, no_rate: m.no_rate,
          member_name: g.member_id ? nameOf.get(g.member_id) || '—' : null,
          progress: goalProgress(actual.get(g.id) || 0, m.target, g.period_start, g.period_end, today),
        }
      }),
    })
  } catch (e) { return sendError(res, e) }
}
