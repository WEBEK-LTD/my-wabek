import type { NextApiRequest, NextApiResponse } from 'next'
import { allow, accountTz, check, getSettings, isManager, isUuid, moneyFor, people, requireReports, sendError, str } from '@/lib/reports/server'
import { memberStatement } from '@/lib/reports/goals-server'
import { isDay } from '@/lib/reports/core/dates'

/**
 * GET    /api/reports/commissions/payouts?member_id      paid statements (newest first)
 * POST   /api/reports/commissions/payouts { member_id, from, to, amount?, note? }   mark the open deals of the statement
 *        paid (owner / admin); amount = the open commission the person saw, refused when it is another one by now
 * DELETE /api/reports/commissions/payouts?id                               undo (owner / admin)
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allow(req, res, ['GET', 'POST', 'DELETE'])) return
  const ctx = await requireReports(req, res, 'goals')
  if (!ctx) return
  try {
    if (req.method === 'GET') {
      let q = ctx.db.from('commission_payouts').select('id, member_id, period_start, period_end, amount, currency, note, paid_at, paid_by').eq('user_id', ctx.ownerId)
      if (isUuid(req.query.member_id)) q = q.eq('member_id', req.query.member_id)
      return res.status(200).json({ payouts: check(await q.order('paid_at', { ascending: false }).limit(200)) })
    }
    if (!isManager(ctx)) return res.status(403).json({ error: 'Only the owner or an admin can pay commissions', code: 'member_forbidden' })
    if (req.method === 'DELETE') {
      if (!isUuid(req.query.id)) return res.status(404).json({ error: 'Not found' })
      check(await ctx.db.from('commission_payouts').delete().eq('id', req.query.id).eq('user_id', ctx.ownerId))
      return res.status(200).json({ ok: true })
    }
    const b = (req.body || {}) as Record<string, unknown>
    if (!isUuid(b.member_id) || !isDay(b.from) || !isDay(b.to) || b.to < b.from) return res.status(400).json({ error: 'Invalid payout', code: 'invalid_payout' })
    if (!(await people(ctx.db, ctx.ownerId)).some(p => p.id === b.member_id)) return res.status(400).json({ error: 'Invalid payout', code: 'invalid_member' })
    const tz = await accountTz(ctx.db, ctx.ownerId)
    const money = await moneyFor(ctx.db, ctx.ownerId, await getSettings(ctx.db, ctx.ownerId))
    const st = await memberStatement(ctx.db, ctx.ownerId, b.member_id, { from: b.from, to: b.to }, tz, money.conv)
    const alreadyPaid = () => res.status(409).json({ error: 'This statement is already marked as paid', code: 'already_paid' })
    if (!st.open.count) return alreadyPaid()
    if (typeof b.amount === 'number' && b.amount !== st.open.commission) return res.status(409).json({ error: 'The statement has changed', code: 'statement_changed' })
    const { data, error } = await ctx.db.from('commission_payouts').insert({
      user_id: ctx.ownerId, member_id: b.member_id, period_start: b.from, period_end: b.to, amount: st.open.commission, currency: money.currency,
      lines: st.lines.filter(l => !l.paid_at), note: str(b.note, 300) || null, paid_by: ctx.personId,
    }).select('*').single()
    if (error?.code === '23505') return alreadyPaid() // somebody else paid one of the deals just now (migration 460)
    return res.status(201).json({ payout: check({ data, error }) })
  } catch (e) { return sendError(res, e) }
}
