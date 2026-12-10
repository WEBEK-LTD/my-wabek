import type { NextApiRequest, NextApiResponse } from 'next'
import { v1Growth } from '@/lib/growth/v1'
import { validateCoupon } from '@/lib/growth/loyalty'

// POST /api/v1/growth/coupons/validate — { code, amount, phone? } → { valid, discount, reason? }
// Checks a code at checkout without using it (the use is recorded by POST /api/v1/growth/purchases with coupon_code).
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const g = await v1Growth(req, res, { feature: 'allow_loyalty', permission: 'contacts:read', methods: ['POST'] })
  if (!g) return
  const code = typeof g.body.code === 'string' ? g.body.code : ''
  const amount = Number(g.body.amount) || 0
  if (!code) return res.status(400).json({ error: 'code required' })
  const r = await validateCoupon(g.auth.userId, code, amount, typeof g.body.phone === 'string' ? g.body.phone : null)
  if (!r.ok) return res.status(200).json({ valid: false, reason: r.reason })
  return res.status(200).json({
    valid: true, code: r.coupon.code, discount: r.discount, discount_type: r.coupon.discount_type, discount_value: Number(r.coupon.discount_value),
    expires_at: r.coupon.expires_at || null,
  })
}
