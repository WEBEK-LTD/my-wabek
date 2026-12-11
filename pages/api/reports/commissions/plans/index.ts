import type { NextApiRequest, NextApiResponse } from 'next'
import { allow, check, people, requireReports, sendError } from '@/lib/reports/server'
import { loadCommissionPlans, parsePlan } from '@/lib/reports/goals-server'

/**
 * GET  /api/reports/commissions/plans
 * POST /api/reports/commissions/plans  { name, kind: percent|tiered|product, rules, member_ids?: uuid[], is_active? }
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allow(req, res, ['GET', 'POST'])) return
  const ctx = await requireReports(req, res, 'goals')
  if (!ctx) return
  try {
    if (req.method === 'GET') {
      const [plans, team, products] = await Promise.all([
        loadCommissionPlans(ctx.db, ctx.ownerId), people(ctx.db, ctx.ownerId),
        ctx.db.from('commerce_products').select('id, name').eq('user_id', ctx.ownerId).order('name').limit(500),
      ])
      return res.status(200).json({ plans, members: team.filter(p => p.active).map(p => ({ id: p.id, name: p.name })), products: products.error ? [] : products.data || [] })
    }
    const parsed = await parsePlan(ctx.db, ctx.ownerId, (req.body || {}) as Record<string, unknown>)
    if ('error' in parsed) return res.status(400).json({ error: 'Invalid commission plan', code: parsed.error })
    const row = check(await ctx.db.from('commission_plans').insert({ user_id: ctx.ownerId, created_by: ctx.personId, ...parsed }).select('*').single())
    return res.status(201).json({ plan: row })
  } catch (e) { return sendError(res, e) }
}
