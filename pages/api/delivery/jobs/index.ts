import type { NextApiRequest, NextApiResponse } from 'next'
import { requireDelivery, createJobs, sendError, isUuid, type OrderRef } from '@/lib/delivery/server'
import { isDateKey } from '@/lib/delivery/core'
import { allow, body } from '@/lib/delivery/api'

/**
 * POST /api/delivery/jobs  { orders: [{ kind: 'commerce'|'cod', id }], courier_id?: uuid | 'auto' | null, route_date?, notes? }
 * → { created: Job[], skipped: [{ kind, id, code }] }
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allow(req, res, ['POST'])) return
  const ctx = await requireDelivery(req, res)
  if (!ctx) return
  const b = body(req)
  const orders: OrderRef[] = (Array.isArray(b.orders) ? b.orders : [])
    .filter((o: { kind?: string; id?: string }) => (o?.kind === 'commerce' || o?.kind === 'cod') && isUuid(o.id))
    .map((o: OrderRef) => ({ kind: o.kind, id: o.id }))
  if (!orders.length) return res.status(400).json({ error: 'Choose at least one order', code: 'invalid_fields', fields: ['orders'] })
  const courier = b.courier_id === 'auto' ? 'auto' : isUuid(b.courier_id) ? b.courier_id : null
  try {
    const r = await createJobs(ctx, { orders, courier, routeDate: isDateKey(b.route_date) ? b.route_date : null, notes: b.notes })
    return res.status(201).json(r)
  } catch (e) { return sendError(res, e) }
}
