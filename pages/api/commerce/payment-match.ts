// POST /api/commerce/payment-match { amount?, currency?, reference?, phone?, text? }
// Orders a manual transfer (InstaPay / Vodafone Cash / bank receipt) may pay,
// best first. Used by the inbox and by receipt reading.
import type { NextApiRequest, NextApiResponse } from 'next'
import { requireCommerce } from '@/lib/commerce/access'
import { findOrdersForPaymentMatch } from '@/lib/commerce/orders'
import { allow, body, sendError } from '@/lib/commerce/api'
import { recordAccess } from '@/lib/governance/scope'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allow(req, res, ['POST'])) return
  const c = await requireCommerce(req, res, { write: false })
  if (!c) return
  const b = body(req)
  try {
    const matches = await findOrdersForPaymentMatch(c.ownerId, {
      amount: b.amount === undefined || b.amount === '' ? null : Number(b.amount),
      currency: b.currency ? String(b.currency).toUpperCase() : null,
      reference: b.reference ? String(b.reference).slice(0, 40) : null,
      phone: b.phone ? String(b.phone).slice(0, 30) : null,
      text: b.text ? String(b.text).slice(0, 5000) : null,
      limit: 5,
    }, await recordAccess(c.user))
    return res.status(200).json({ matches })
  } catch (e) { return sendError(res, e, 'payment match') }
}
