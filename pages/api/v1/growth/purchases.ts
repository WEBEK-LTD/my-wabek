import type { NextApiRequest, NextApiResponse } from 'next'
import { v1Growth } from '@/lib/growth/v1'
import { recordPurchase } from '@/lib/growth/purchase'
import { closeCartsForOrder } from '@/lib/growth/carts'
import { digits } from '@/lib/growth/core/loyalty-core'

// POST /api/v1/growth/purchases — a customer placed / paid an order (any shop).
// Body: { order_id*, phone*, amount*, currency?, name?, coupon_code?, cart_id?, source?: 'woocommerce'|'api', status?: 'paid'|'placed', review_request?: boolean }
// status "placed" = ordered but not paid yet: only closes the customer's open carts.
// Effects (each on when the plan and settings allow): coupon use recorded,
// loyalty points, referral conversion, open abandoned carts closed (recovered),
// review request scheduled. Idempotent per order_id.
// Needs a key with contacts:write and a plan with loyalty, referrals, reviews or cart recovery.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const g = await v1Growth(req, res, { feature: ['allow_loyalty', 'allow_referrals', 'allow_review_requests', 'allow_cart_recovery'], permission: 'contacts:write', methods: ['POST'] })
  if (!g) return
  const b = g.body
  const orderId = String(b.order_id ?? b.id ?? '').trim().slice(0, 100)
  const phone = digits(b.phone)
  const amount = Number(b.amount ?? b.total)
  if (!orderId) return res.status(400).json({ error: 'order_id required' })
  if (phone.length < 7) return res.status(400).json({ error: 'phone required (international format, digits)' })
  if (!Number.isFinite(amount) || amount < 0) return res.status(400).json({ error: 'amount required' })
  const source = b.source === 'woocommerce' ? 'woocommerce' : 'api'
  // status "placed" (ordered, not paid yet): only stop the cart reminders.
  if (b.status === 'placed') {
    const recovered = g.plan.features.allow_cart_recovery
      ? await closeCartsForOrder({ userId: g.auth.userId, phone, source, externalId: b.cart_id != null ? String(b.cart_id).slice(0, 200) : null, orderRef: `${source}:${orderId}`, amount })
      : 0
    return res.status(200).json({ ok: true, carts_recovered: recovered })
  }
  const result = await recordPurchase({
    userId: g.auth.userId, phone, amount, orderRef: `${source}:${orderId}`, source,
    name: typeof b.name === 'string' ? b.name.slice(0, 120) : null, currency: typeof b.currency === 'string' ? b.currency.slice(0, 3).toUpperCase() : null,
    couponCode: typeof b.coupon_code === 'string' ? b.coupon_code : null, cartExternalId: b.cart_id != null ? String(b.cart_id).slice(0, 200) : null,
    reviewRequest: b.review_request !== false,
  })
  return res.status(200).json({ ok: true, ...result })
}
