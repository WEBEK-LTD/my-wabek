// POST /api/commerce/orders/:id/pay { provider, method?, amount?, installment_id?, send? }
// → payment link / Fawry reference / manual instructions, sent on WhatsApp.
// POST … { received: true, method, amount?, installment_id?, key? }  records money the team already has (nothing is asked from the customer).
import type { NextApiRequest, NextApiResponse } from 'next'
import { requireCommerce } from '@/lib/commerce/access'
import { createPayment, recordReceivedPayment } from '@/lib/commerce/payments'
import { isPaymentProvider } from '@/lib/commerce/constants'
import { allow, body, isUuid, q, sendError } from '@/lib/commerce/api'
import { outOfScope } from '@/lib/governance/scope'
import { auditOrderChange } from '@/lib/commerce/audit'
import { getOrder } from '@/lib/commerce/orders'
import { supabaseAdmin } from '@/lib/supabase'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allow(req, res, ['POST'])) return
  const c = await requireCommerce(req, res)
  if (!c) return
  const id = q(req, 'id')
  if (!isUuid(id)) return res.status(404).json({ error: 'Order not found' })
  if (await outOfScope(c.user, 'order', id)) return res.status(404).json({ error: 'Order not found', code: 'not_found' })
  const b = body(req)
  const amount = b.amount === undefined || b.amount === '' ? null : Number(b.amount)
  if (b.received === true) {
    try {
      const before = (await getOrder(supabaseAdmin(), c.ownerId, id))?.order
      const r = await recordReceivedPayment(c.ownerId, {
        orderId: id, method: String(b.method || ''), amount, installmentId: isUuid(b.installment_id) ? b.installment_id : null,
        key: typeof b.key === 'string' && b.key ? b.key : null, actorId: c.actorId,
      })
      if (before) await auditOrderChange(req, c.user, before, r.order)
      return res.status(200).json({ order: r.order })
    } catch (e) { return sendError(res, e, 'record payment') }
  }
  const provider = b.provider === 'manual' ? 'manual' : isPaymentProvider(b.provider) ? b.provider : null
  if (!provider) return res.status(400).json({ error: 'Choose a payment method', code: 'invalid_provider' })
  try {
    const r = await createPayment({
      userId: c.ownerId, orderId: id, provider, method: b.method || null, actorId: c.actorId, amount,
      installmentId: isUuid(b.installment_id) ? b.installment_id : null, send: b.send !== false,
    })
    return res.status(200).json({ payment: r.payment, url: r.url, reference_code: r.referenceCode, sent: r.sent })
  } catch (e) { return sendError(res, e, 'pay') }
}
