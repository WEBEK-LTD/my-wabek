import type { NextApiRequest, NextApiResponse } from 'next'
import { v1Delivery } from '@/lib/delivery/api-v1'
import { check, createJobs, getSettings, isUuid, jobOut, jobsInAccess, sendError, type OrderRef } from '@/lib/delivery/server'
import { dayKey, isDateKey, isJobStatus } from '@/lib/delivery/core'
import { refuseParams } from '@/lib/api-params'

/**
 * GET  /api/v1/delivery/jobs?date=YYYY-MM-DD&status=a,b&courier_id=  (crm:read) → { date, jobs }
 * POST /api/v1/delivery/jobs  { orders: [{ kind: 'commerce'|'cod', id }], courier_id?: uuid|'auto', route_date?, notes? }  (crm:write)
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await v1Delivery(req, res, ['GET', 'POST'])
  if (!ctx) return
  try {
    if (req.method === 'GET') {
      if (refuseParams(res, req.query, { date: 'date', courier_id: 'uuid' })) return
      const s = await getSettings(ctx.db, ctx.ownerId)
      const date = isDateKey(req.query.date) ? String(req.query.date) : dayKey(Date.now(), s.timezone)
      let q = ctx.db.from('delivery_jobs').select('*').eq('user_id', ctx.ownerId).eq('route_date', date)
      const statuses = String(req.query.status || '').split(',').filter(isJobStatus)
      if (statuses.length) q = q.in('status', statuses)
      if (isUuid(req.query.courier_id)) q = q.eq('courier_id', req.query.courier_id)
      const rows = await jobsInAccess(ctx.records, (check(await q.order('sequence').limit(1000)) || []) as Record<string, unknown>[])
      return res.status(200).json({ date, jobs: rows.map(j => jobOut(j)) })
    }
    const b = (req.body || {}) as Record<string, unknown>
    const orders = (Array.isArray(b.orders) ? b.orders : []).filter((o: OrderRef) => (o?.kind === 'commerce' || o?.kind === 'cod') && isUuid(o.id)) as OrderRef[]
    if (!orders.length) return res.status(400).json({ error: 'orders is required: [{ kind, id }]', code: 'invalid_fields', fields: ['orders'] })
    if (b.courier_id !== undefined && b.courier_id !== null && b.courier_id !== 'auto' && !isUuid(b.courier_id)) return res.status(400).json({ error: 'courier_id must be the id of a courier, "auto" or null', code: 'courier_not_found' })
    if (b.route_date !== undefined && b.route_date !== null && !isDateKey(b.route_date)) return res.status(400).json({ error: 'route_date must be YYYY-MM-DD', code: 'invalid_fields', fields: ['route_date'] })
    const courier = b.courier_id === 'auto' ? 'auto' : isUuid(b.courier_id) ? b.courier_id : null
    return res.status(201).json(await createJobs(ctx, { orders, courier, routeDate: isDateKey(b.route_date) ? b.route_date : null, notes: typeof b.notes === 'string' ? b.notes : null }))
  } catch (e) { return sendError(res, e) }
}
