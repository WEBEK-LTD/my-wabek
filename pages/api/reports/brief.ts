import type { NextApiRequest, NextApiResponse } from 'next'
import { allow, accountTz, getSettings, isManager, moneyFor, requirePerson, sendError } from '@/lib/reports/server'
import { teamDay } from '@/lib/reports/today'
import { teamTotals } from '@/lib/reports/core/brief'

/**
 * GET /api/reports/brief — "My day": the person's counts for today; the owner
 * and admins also get the team version with up to three suggested actions.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allow(req, res, ['GET'])) return
  const ctx = await requirePerson(req, res, 'brief')
  if (!ctx) return
  try {
    const settings = await getSettings(ctx.db, ctx.ownerId)
    const [tz, money] = await Promise.all([accountTz(ctx.db, ctx.ownerId), moneyFor(ctx.db, ctx.ownerId, settings)])
    const manager = isManager(ctx)
    const day = await teamDay(ctx.db, ctx.ownerId, settings, tz, money.conv, new Date(), manager ? undefined : ctx.personId)
    const me = day.people.find(p => p.member_id === ctx.personId) || null
    return res.status(200).json({
      day: day.day, timezone: tz, me, manager,
      team: manager ? { totals: { ...teamTotals(day.people), unanswered_unassigned: day.unassigned_waiting }, people: day.people, suggestions: day.suggestions } : null,
      settings: { unanswered_after_min: settings.unanswered_after_min, hot_lead_score: settings.hot_lead_score },
    })
  } catch (e) { return sendError(res, e) }
}
