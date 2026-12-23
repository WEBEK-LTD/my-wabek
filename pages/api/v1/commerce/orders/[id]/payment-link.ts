// POST /api/v1/commerce/orders/:id/payment-link { provider, method?, amount?, send? }
// → { url, reference_code, payment_id } (Stripe, Paymob, iyzico, Fawry, Moyasar, Tabby, Tamara, or "manual")
// Docs: /docs/api/commerce
import type { NextApiRequest, NextApiResponse } from 'next'
import { v1Commerce } from '@/lib/commerce/v1'
import { createPayment } from '@/lib/commerce/payments'
import { isPaymentProvider } from '@/lib/commerce/constants'
import { body as readBody, isUuid, q, sendError } from '@/lib/commerce/api'
import { apiOutOfScope } from '@/lib/governance/scope'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST' && req.method !== 'OPTIONS') return res.status(405).json({ error: 'Method not allowed' })
  const c = await v1Commerce(req, res, { write: true })
  if (!c) return
  const id = q(req, 'id')
  if (!isUuid(id) || await apiOutOfScope(c.auth, 'order', id)) return res.status(404).json({ error: 'Order not found', code: 'not_found' })
  const b = readBody(req)
  const provider = b.provider === 'manual' ? 'manual' : isPaymentProvider(b.provider) ? b.provider : null
  if (!provider) return res.status(400).json({ error: 'provider required', code: 'invalid_provider' })
  try {
    const r = await createPayment({ userId: c.userId, orderId: id, provider, method: b.method || null, amount: b.amount ?? null, actorId: c.actorId, send: b.send === true })
    return res.status(200).json({ payment_id: r.payment?.id, url: r.url, reference_code: r.referenceCode, sent: r.sent ? r.sent.ok : false })
  } catch (e) { return sendError(res, e, 'v1 payment link') }
}
