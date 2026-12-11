import type { NextApiRequest, NextApiResponse } from 'next'
import { allow, check, requireReports, sendError } from '@/lib/reports/server'
import { claimRoles, listVisible, out, patchFrom } from '@/lib/reports/dashboards'
import { starterWidgets } from '@/lib/reports/core/widgets'

/**
 * GET  /api/reports/dashboards   dashboards this person can see + the one their role opens first
 * POST /api/reports/dashboards   { name, description?, visibility?, default_roles?, widgets? | template: 'starter' | 'blank' }
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allow(req, res, ['GET', 'POST'])) return
  const ctx = await requireReports(req, res, 'dashboards')
  if (!ctx) return
  try {
    const rows = await listVisible(ctx)
    if (req.method === 'GET') {
      const list = rows.map(d => out(ctx, d))
      const def = list.find(d => d.visibility === 'team' && d.default_roles.includes(ctx.role)) || list.find(d => d.mine) || list[0] || null
      const { count } = await ctx.db.from('report_dashboards').select('id', { count: 'exact', head: true }).eq('user_id', ctx.ownerId)
      return res.status(200).json({
        dashboards: list, default_id: def?.id || null, role: ctx.role,
        limits: { max: ctx.access.maxDashboards, used: count || 0 }, advanced: ctx.access.advanced,
        can_manage_roles: ctx.role === 'owner' || ctx.role === 'admin',
      })
    }
    const max = ctx.access.maxDashboards
    if (max >= 0) {
      const { count, error } = await ctx.db.from('report_dashboards').select('id', { count: 'exact', head: true }).eq('user_id', ctx.ownerId)
      if (error) throw error
      if ((count || 0) >= max) return res.status(403).json({ error: 'Dashboard limit reached for your plan', code: 'plan_limit', limit: max, upgrade_required: true })
    }
    const b = (req.body || {}) as Record<string, unknown>
    const { patch, error } = patchFrom(ctx, { name: b.name ?? '', ...b })
    if (error) return res.status(error === 'forbidden_roles' ? 403 : 400).json({ error: 'Invalid dashboard', code: error })
    if (!('widgets' in b)) patch.widgets = b.template === 'blank' ? [] : starterWidgets(ctx.access.advanced)
    const row = check(await ctx.db.from('report_dashboards').insert({
      user_id: ctx.ownerId, created_by: ctx.personId, visibility: 'private', default_roles: [], position: rows.length, ...patch,
    }).select('*').single())
    await claimRoles(ctx, row.id, (patch.default_roles as string[]) || [])
    return res.status(201).json({ dashboard: out(ctx, row) })
  } catch (e) { return sendError(res, e) }
}
