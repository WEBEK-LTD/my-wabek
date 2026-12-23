import type { NextApiRequest, NextApiResponse } from 'next'
import { allow, accountTz, check, isUuid, moneyFor, requireReports, sendError } from '@/lib/reports/server'
import { sanitizeGoal } from '@/lib/reports/core/goals'
import { localDay } from '@/lib/reports/core/dates'

/** PUT /api/reports/goals/:id (full goal body; a revenue target is in the currency the goal was set in) · DELETE /api/reports/goals/:id */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allow(req, res, ['PUT', 'DELETE'])) return
  const ctx = await requireReports(req, res, 'goals')
  if (!ctx) return
  const id = String(req.query.id || '')
  if (!isUuid(id)) return res.status(404).json({ error: 'Not found' })
  try {
    const cur = check(await ctx.db.from('sales_goals').select('id, metric, currency').eq('id', id).eq('user_id', ctx.ownerId).maybeSingle()) as { metric: string; currency: string | null } | null
    if (!cur) return res.status(404).json({ error: 'Not found' })
    if (req.method === 'DELETE') {
      check(await ctx.db.from('sales_goals').delete().eq('id', id).eq('user_id', ctx.ownerId))
      return res.status(200).json({ ok: true })
    }
    const g = sanitizeGoal((req.body || {}) as Record<string, unknown>, localDay(Date.now(), await accountTz(ctx.db, ctx.ownerId)))
    if (!g.ok) return res.status(400).json({ error: 'Invalid goal', code: g.error })
    const currency = g.goal.metric !== 'revenue' ? null : (cur.metric === 'revenue' && cur.currency) || (await moneyFor(ctx.db, ctx.ownerId)).currency
    const row = check(await ctx.db.from('sales_goals').update({ ...g.goal, currency, updated_at: new Date().toISOString() }).eq('id', id).eq('user_id', ctx.ownerId).select('*').single())
    return res.status(200).json({ goal: row })
  } catch (e) { return sendError(res, e) }
}
