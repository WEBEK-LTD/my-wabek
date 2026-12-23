// GET   /api/v1/commerce/orders/:id
// PATCH /api/v1/commerce/orders/:id   { status, tracking?, notify? }
// Docs: /docs/api/commerce
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { v1Commerce, publicOrder } from '@/lib/commerce/v1'
import { getOrder, updateOrderStatus } from '@/lib/commerce/orders'
import { ORDER_STATUSES, type OrderStatus } from '@/lib/commerce/constants'
import { body as readBody, isUuid, q, sendError } from '@/lib/commerce/api'
import { apiOutOfScope } from '@/lib/governance/scope'
import { auditOrderChange } from '@/lib/commerce/audit'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!['GET', 'PATCH', 'OPTIONS'].includes(String(req.method))) return res.status(405).json({ error: 'Method not allowed' })
  const c = await v1Commerce(req, res, { write: req.method === 'PATCH' })
  if (!c) return
  const id = q(req, 'id')
  if (!isUuid(id) || await apiOutOfScope(c.auth, 'order', id)) return res.status(404).json({ error: 'Order not found', code: 'not_found' })
  const db = supabaseAdmin()
  try {
    if (req.method === 'PATCH') {
      const b = readBody(req)
      if (!(ORDER_STATUSES as readonly string[]).includes(b.status)) return res.status(400).json({ error: 'status required', code: 'invalid_status' })
      const before = (await getOrder(db, c.userId, id))?.order
      const after = await updateOrderStatus(c.userId, id, { to: b.status as OrderStatus, actorId: c.actorId, notify: b.notify !== false, tracking: b.tracking ? String(b.tracking).slice(0, 200) : null })
      if (before) await auditOrderChange(req, { userId: c.userId, actualUserId: c.actorId === c.userId ? undefined : c.actorId, email: '' }, before, after)
    }
    const found = await getOrder(db, c.userId, id)
    if (!found) return res.status(404).json({ error: 'Order not found', code: 'not_found' })
    return res.status(200).json({ order: publicOrder(found.order, found.items) })
  } catch (e) { return sendError(res, e, 'v1 order') }
}
