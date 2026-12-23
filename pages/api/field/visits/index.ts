// GET  /api/field/visits?date=YYYY-MM-DD&rep=me|all|<id> → the day's visits with customers and their points
// GET  /api/field/visits?contact_id=… → a customer's visit history
// POST /api/field/visits { contact_ids | contact_id, planned_date, rep_id?, purpose? } → planned visits
import type { NextApiRequest, NextApiResponse } from 'next'
import { VISIT_COLUMNS, planVisits, visitRights, withCustomers, type VisitRow } from '@/lib/field-team/visits'
import { loadFieldSettings, publicSettings } from '@/lib/field-team/geo'
import { badRequest, body, check, isUuid, requireField, sendError } from '@/lib/field-team/server'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireField(req, res, 'map')
  if (!ctx) return
  const { db, ownerId } = ctx
  try {
    if (req.method === 'GET') {
      let q = db.from('field_visits').select(VISIT_COLUMNS).eq('user_id', ownerId)
      if (isUuid(req.query.contact_id)) q = q.eq('contact_id', String(req.query.contact_id)).order('created_at', { ascending: false }).limit(100)
      else {
        const date = typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date) ? req.query.date : null
        if (!date) throw badRequest('invalid_date', 'date is required', 'date')
        q = q.eq('planned_date', date).order('route_position', { ascending: true, nullsFirst: false }).order('created_at').limit(300)
      }
      const rep = String(req.query.rep || 'me')
      if (!ctx.isManager || rep === 'me') q = q.eq('rep_id', ctx.actorId)
      else if (isUuid(rep)) q = q.eq('rep_id', rep)
      const visits = (check(await q) || []) as VisitRow[]
      const [rows, settings] = await Promise.all([withCustomers(db, ownerId, visits), loadFieldSettings(db, ownerId)])
      return res.status(200).json({
        visits: rows.map(v => ({ ...v, ...visitRights(ctx, v) })),
        settings: publicSettings(settings), me: ctx.actorId, is_manager: ctx.isManager,
      })
    }
    if (req.method === 'POST') {
      const created = await planVisits(ctx, body(req))
      return res.status(201).json({ visits: created, created: created.length })
    }
    return res.status(405).json({ error: 'Method not allowed' })
  } catch (e) {
    return sendError(res, e, 'field/visits')
  }
}
