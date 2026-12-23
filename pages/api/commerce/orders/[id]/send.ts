// POST /api/commerce/orders/:id/send — send the order summary to the customer.
import type { NextApiRequest, NextApiResponse } from 'next'
import { requireCommerce } from '@/lib/commerce/access'
import { sendOrderSummary } from '@/lib/commerce/orders'
import { allow, isUuid, q, sendError } from '@/lib/commerce/api'
import { outOfScope } from '@/lib/governance/scope'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allow(req, res, ['POST'])) return
  const c = await requireCommerce(req, res)
  if (!c) return
  const id = q(req, 'id')
  if (!isUuid(id)) return res.status(404).json({ error: 'Order not found' })
  if (await outOfScope(c.user, 'order', id)) return res.status(404).json({ error: 'Order not found', code: 'not_found' })
  try {
    const r = await sendOrderSummary(c.ownerId, id, c.actorId)
    if (!r.ok) return res.status(r.error === 'outside_window' ? 409 : 502).json({ error: r.error === 'outside_window' ? 'The customer has not written in the last 24 hours: only an approved template can be sent.' : 'The message could not be sent.', code: r.error })
    return res.status(200).json({ ok: true })
  } catch (e) { return sendError(res, e, 'send summary') }
}
