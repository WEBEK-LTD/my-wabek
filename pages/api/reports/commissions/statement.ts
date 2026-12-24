import type { NextApiRequest, NextApiResponse } from 'next'
import { memberCan } from '@/lib/auth'
import { allow, accountTz, getSettings, isUuid, moneyFor, requirePerson, sendError } from '@/lib/reports/server'
import { inAccount, memberStatement, statementPeople } from '@/lib/reports/goals-server'
import { periodBounds } from '@/lib/reports/core/goals'
import { round2 } from '@/lib/reports/core/sales'
import { localDay } from '@/lib/reports/core/dates'
import { qs, rangeFromQuery } from '@/lib/reports/api'

/**
 * GET /api/reports/commissions/statement?member_id&from&to | preset=last_month   (default: this month, yourself)
 * "This month" is the whole calendar month, so its payouts are found on every day of it.
 * `members`: the active team, and people who left or are suspended but have won deals or a payout in the range.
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
    const month = periodBounds('month', localDay(Date.now(), tz))
    const preset = qs(req, 'preset')
    const range = preset === 'mtd' || (!preset && !qs(req, 'from')) ? { from: month.start, to: month.end } : rangeFromQuery(req, tz, 366)
    if (!(await inAccount(ctx.db, ctx.ownerId, memberId))) return res.status(404).json({ error: 'Not found' })
    const team = await statementPeople(ctx.db, ctx.ownerId, range, tz, memberId)
    const settings = await getSettings(ctx.db, ctx.ownerId)
    const money = await moneyFor(ctx.db, ctx.ownerId, settings)
    const { payouts, ...st } = await memberStatement(ctx.db, ctx.ownerId, memberId, range, tz, money.conv)
    const last = payouts[payouts.length - 1]
    return res.status(200).json({
      range, currency: money.currency, member_id: memberId, statement: st, payouts,
      // App 1.1.0 shows this one: what was paid for the period in all.
      payout: last ? { ...last, amount: round2(payouts.filter(p => p.currency === last.currency).reduce((s, p) => s + p.amount, 0)) } : null,
      members: (canSeeTeam ? team : team.filter(p => p.id === ctx.personId)).map(p => ({ id: p.id, name: p.name, active: p.active })),
      can_pay: ctx.role === 'owner' || ctx.role === 'admin',
    })
  } catch (e) { return sendError(res, e) }
}
