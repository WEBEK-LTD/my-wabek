import type { NextApiRequest, NextApiResponse } from 'next'
import { memberCan } from '@/lib/auth'
import { allow, accountTz, check, getSettings, isUuid, moneyFor, people, requirePerson, sendError } from '@/lib/reports/server'
import { memberStatement } from '@/lib/reports/goals-server'
import { periodBounds } from '@/lib/reports/core/goals'
import { localDay } from '@/lib/reports/core/dates'
import { qs, rangeFromQuery } from '@/lib/reports/api'

/**
 * GET /api/reports/commissions/statement?member_id&from&to   (default: this month, yourself)
 * Anyone sees their own statement; other people's need the reports section.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allow(req, res, ['GET'])) return
  const ctx = await requirePerson(req, res, 'goals')
  if (!ctx) return
  const memberId = isUuid(qs(req, 'member_id')) ? qs(req, 'member_id') : ctx.personId
  const canSeeTeam = memberCan(ctx.user, 'reports', 'GET')
  if (memberId !== ctx.personId && !canSeeTeam) return res.status(403).json({ error: 'Your team role does not allow this action', code: 'member_forbidden' })
  try {
    const tz = await accountTz(ctx.db, ctx.ownerId)
    const range = qs(req, 'from') || qs(req, 'preset') ? rangeFromQuery(req, tz, 366) : (() => { const b = periodBounds('month', localDay(Date.now(), tz)); return { from: b.start, to: b.end } })()
    const team = await people(ctx.db, ctx.ownerId)
    if (!team.some(p => p.id === memberId)) return res.status(404).json({ error: 'Not found' })
    const settings = await getSettings(ctx.db, ctx.ownerId)
    const money = await moneyFor(ctx.db, ctx.ownerId, settings)
    const st = await memberStatement(ctx.db, ctx.ownerId, memberId, range, tz, money.conv)
    const payout = check(await ctx.db.from('commission_payouts').select('id, amount, currency, paid_at, note, paid_by')
      .eq('user_id', ctx.ownerId).eq('member_id', memberId).eq('period_start', range.from).eq('period_end', range.to).maybeSingle())
    return res.status(200).json({
      range, currency: money.currency, member_id: memberId, statement: st, payout,
      members: canSeeTeam ? team.filter(p => p.active).map(p => ({ id: p.id, name: p.name })) : team.filter(p => p.id === ctx.personId).map(p => ({ id: p.id, name: p.name })),
      can_pay: ctx.role === 'owner' || ctx.role === 'admin',
    })
  } catch (e) { return sendError(res, e) }
}
