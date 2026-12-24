import type { NextApiRequest, NextApiResponse } from 'next'
import { allow, check, isUuid, requireReports, sendError } from '@/lib/reports/server'
import { parsePlan } from '@/lib/reports/goals-server'

/** PUT /api/reports/commissions/plans/:id (full plan body) · DELETE /api/reports/commissions/plans/:id */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allow(req, res, ['PUT', 'DELETE'])) return
  const ctx = await requireReports(req, res, 'goals')
  if (!ctx) return
  const id = String(req.query.id || '')
  if (!isUuid(id)) return res.status(404).json({ error: 'Not found' })
  try {
    const cur = check(await ctx.db.from('commission_plans').select('id, member_ids').eq('id', id).eq('user_id', ctx.ownerId).maybeSingle())
    if (!cur) return res.status(404).json({ error: 'Not found' })
    if (req.method === 'DELETE') {
      check(await ctx.db.from('commission_plans').delete().eq('id', id).eq('user_id', ctx.ownerId))
      return res.status(200).json({ ok: true })
    }
    const parsed = await parsePlan(ctx.db, ctx.ownerId, (req.body || {}) as Record<string, unknown>, cur.member_ids || [])
    if ('error' in parsed) return res.status(400).json({ error: 'Invalid commission plan', code: parsed.error })
    const row = check(await ctx.db.from('commission_plans').update({ ...parsed, updated_at: new Date().toISOString() }).eq('id', id).eq('user_id', ctx.ownerId).select('*').single())
    return res.status(200).json({ plan: row })
  } catch (e) { return sendError(res, e) }
}
