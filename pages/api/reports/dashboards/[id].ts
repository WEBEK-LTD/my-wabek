import type { NextApiRequest, NextApiResponse } from 'next'
import { allow, check, isUuid, requireReports, sendError } from '@/lib/reports/server'
import { canEdit, canOnlyDelete, canSee, claimRoles, out, patchFrom, type DashboardRow } from '@/lib/reports/dashboards'

/**
 * GET    /api/reports/dashboards/:id
 * PUT    /api/reports/dashboards/:id   { name?, description?, visibility?, default_roles?, widgets?, position? }
 * DELETE /api/reports/dashboards/:id   (the owner and admins: also private ones of others)
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allow(req, res, ['GET', 'PUT', 'DELETE'])) return
  const ctx = await requireReports(req, res, 'dashboards')
  if (!ctx) return
  const id = String(req.query.id || '')
  if (!isUuid(id)) return res.status(404).json({ error: 'Not found' })
  try {
    const d = check(await ctx.db.from('report_dashboards').select('*').eq('id', id).eq('user_id', ctx.ownerId).maybeSingle()) as DashboardRow | null
    const deletable = !!d && req.method === 'DELETE' && canOnlyDelete(ctx, d)
    if (!d || !(canSee(ctx, d) || deletable)) return res.status(404).json({ error: 'Not found' })
    if (req.method === 'GET') return res.status(200).json({ dashboard: out(ctx, d) })
    if (!deletable && !canEdit(ctx, d)) return res.status(403).json({ error: 'Only its creator or an admin can change this dashboard', code: 'not_editor' })
    if (req.method === 'DELETE') {
      check(await ctx.db.from('report_dashboards').delete().eq('id', id).eq('user_id', ctx.ownerId))
      return res.status(200).json({ ok: true })
    }
    const { patch, error } = patchFrom(ctx, (req.body || {}) as Record<string, unknown>, d)
    if (error) return res.status(error === 'forbidden_roles' || error === 'not_creator' ? 403 : 400).json({ error: 'Invalid dashboard', code: error })
    // A private dashboard is nobody's default.
    if (patch.visibility === 'private' || (d.visibility === 'private' && !patch.visibility)) patch.default_roles = []
    const row = check(await ctx.db.from('report_dashboards').update({ ...patch, updated_at: new Date().toISOString() })
      .eq('id', id).eq('user_id', ctx.ownerId).select('*').single())
    await claimRoles(ctx, id, (patch.default_roles as string[]) || [])
    return res.status(200).json({ dashboard: out(ctx, row) })
  } catch (e) { return sendError(res, e) }
}
