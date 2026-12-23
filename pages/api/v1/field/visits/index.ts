// Public API — field visits (#120).
//   GET  /api/v1/field/visits?date=YYYY-MM-DD&rep_id=&contact_id=&status=   (crm:read)
//   POST /api/v1/field/visits { contact_ids: [...] | contact_id, planned_date, rep_id?, purpose? }   (crm:write)
import type { NextApiRequest, NextApiResponse } from 'next'
import { requireFieldApi } from '@/lib/field-team/v1'
import { VISIT_COLUMNS, planVisits } from '@/lib/field-team/visits'
import { badRequest, body, check, fieldRecords, isUuid, sendError } from '@/lib/field-team/server'
import { applyBranch } from '@/lib/crm-branches/scope'
import { branchContact } from '@/lib/governance/scope'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'POST' && req.method !== 'OPTIONS') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireFieldApi(req, res, 'map')
  if (!ctx) return
  try {
    if (req.method === 'POST') {
      const created = await planVisits(ctx, body(req))
      return res.status(201).json({ visits: created, created: created.length })
    }
    const records = await fieldRecords(ctx)
    let q = applyBranch(ctx.db.from('field_visits').select(branchContact(VISIT_COLUMNS, records)).eq('user_id', ctx.ownerId), records.branches, null, 'contacts.branch_id')
    if (records.scope.mode !== 'all') q = q.in('rep_id', records.scope.memberIds)
    const date = typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date) ? req.query.date : null
    if (req.query.date !== undefined && !date) throw badRequest('invalid_date', 'date must be YYYY-MM-DD', 'date')
    if (date) q = q.eq('planned_date', date)
    if (isUuid(req.query.rep_id)) q = q.eq('rep_id', String(req.query.rep_id))
    if (isUuid(req.query.contact_id)) q = q.eq('contact_id', String(req.query.contact_id))
    if (typeof req.query.status === 'string' && ['planned', 'in_progress', 'done', 'skipped', 'cancelled'].includes(req.query.status)) q = q.eq('status', req.query.status)
    if (!ctx.isManager) q = q.eq('rep_id', ctx.actorId)
    const limit = Math.min(500, Math.max(1, parseInt(String(req.query.limit || '100'), 10) || 100))
    const rows = check(await q.order('planned_date', { ascending: false, nullsFirst: false }).order('route_position', { ascending: true, nullsFirst: false }).limit(limit))
    return res.status(200).json({ visits: rows || [] })
  } catch (e) {
    return sendError(res, e, 'v1/field/visits')
  }
}
