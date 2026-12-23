// GET    /api/field/visits/:id → visit + photo URLs (short-lived) + can_edit, can_delete, next_statuses
// PATCH  /api/field/visits/:id { status?, notes?, outcome?, checkin_*?, checkout_*?, planned_date?, rep_id?, base_version? | base? }
// DELETE /api/field/visits/:id
import type { NextApiRequest, NextApiResponse } from 'next'
import { canTouch, loadVisit, photoUrls, updateVisit, visitRights, withCustomers } from '@/lib/field-team/visits'
import { nextStatuses } from '@/lib/field-team/core/visits'
import { HttpError, body, check, requireField, sendError } from '@/lib/field-team/server'
import { recordAccess, recordVisible } from '@/lib/governance/scope'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireField(req, res, 'map')
  if (!ctx) return
  try {
    const v = await loadVisit(ctx.db, ctx.ownerId, String(req.query.id || ''))
    if (!v || (!canTouch(ctx, v) && !(await recordVisible(await recordAccess(ctx.user), 'contact', v.contact_id)))) throw new HttpError(404, 'not_found', 'Visit not found')
    if (req.method === 'GET') return res.status(200).json({ visit: (await withCustomers(ctx.db, ctx.ownerId, [v]))[0], photos: await photoUrls(v), ...visitRights(ctx, v), next_statuses: nextStatuses(v, ctx.isManager) })
    if (req.method === 'PATCH') {
      const r = await updateVisit(ctx, v, body(req))
      return res.status(200).json(r)
    }
    if (req.method === 'DELETE') {
      if (!canTouch(ctx, v)) throw new HttpError(403, 'not_your_visit', 'This visit belongs to another team member')
      if (v.status === 'done' && !ctx.isManager) throw new HttpError(403, 'manager_only', 'Only a manager can delete a finished visit')
      check(await ctx.db.from('field_visits').delete().eq('id', v.id).eq('user_id', ctx.ownerId))
      return res.status(200).json({ ok: true })
    }
    return res.status(405).json({ error: 'Method not allowed' })
  } catch (e) {
    return sendError(res, e, 'field/visits')
  }
}
