import type { NextApiRequest, NextApiResponse } from 'next'
import { randomUUID } from 'node:crypto'
import { supabaseAdmin } from '@/lib/supabase'
import { growthGuard, dbFail, enteredPhone, pageRange, str } from '@/lib/growth/api'
import { applyPoints, getOrCreateAccount, orderIsUsed, validateCoupon } from '@/lib/growth/loyalty'
import { recordPurchase } from '@/lib/growth/purchase'
import { digits, madeUpRef } from '@/lib/growth/core/loyalty-core'
import { escapeFilterValue, phoneSearch } from '@/lib/security'
import { CUSTOMER_NOT_OPEN, customerRowsInAccess, recipientOutOfScope, recordAccess } from '@/lib/governance/scope'

// GET  /api/growth/loyalty/members?q=&page=&limit=  — customers, the most points first
// POST /api/growth/loyalty/members                  — { action: 'adjust', phone, points, note }
//                                                     { action: 'purchase', phone, name?, amount, order_ref?, coupon_code? }
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await growthGuard(req, res, { feature: 'allow_loyalty' })
  if (!ctx) return
  const db = supabaseAdmin()
  try {
    const access = await recordAccess(ctx.user)
    if (req.method === 'GET') {
      const search = str(req.query.q, 60)
      const matching = (cols: string, opts?: { count: 'exact'; head: true }) => {
        const q = db.from('loyalty_accounts').select(cols, opts).eq('user_id', ctx.ownerId)
        if (!search) return q
        const v = escapeFilterValue(search), phone = phoneSearch(search)
        return q.or(`name.ilike.%${v}%${phone && `,phone.ilike.%${phone}%`}`)
      }
      if (access.limited) {
        // Points accounts have no owner of their own: the customer's decides.
        const { data, error } = await matching('*').order('points_balance', { ascending: false }).order('id').limit(1000)
        if (error) throw error
        const mine = await customerRowsInAccess(access, (data || []) as unknown as { contact_id: string | null; phone: string }[])
        const [from, to] = pageRange(req)
        return res.status(200).json({ members: mine.slice(from, to + 1), total: mine.length })
      }
      const [list, count] = await Promise.all([
        matching('*').order('points_balance', { ascending: false }).order('id').range(...pageRange(req)),
        matching('id', { count: 'exact', head: true }),
      ])
      if (list.error || count.error) throw list.error || count.error
      return res.status(200).json({ members: list.data || [], total: count.count || 0 })
    }
    const b = (req.body || {}) as Record<string, unknown>
    const phone = b.action === 'purchase' ? await enteredPhone(ctx.ownerId, b.phone) : digits(b.phone)
    if (phone.length < 7) return res.status(400).json({ error: 'Enter a valid phone number with country code', code: 'invalid_phone' })
    if (await recipientOutOfScope(access, { phone })) return res.status(400).json(CUSTOMER_NOT_OPEN)
    if (b.action === 'purchase') {
      const amount = Number(b.amount)
      if (!Number.isFinite(amount) || amount <= 0) return res.status(400).json({ error: 'Enter the order amount', code: 'invalid_amount' })
      const ref = str(b.order_ref, 100), coupon = str(b.coupon_code, 40)
      // Somebody types this at the counter: a used order number or a refused code books nothing, so that they can put it right.
      if (ref && await orderIsUsed(ctx.ownerId, ref)) return res.status(409).json({ error: 'This order number was already recorded', code: 'order_used', field: 'order_ref' })
      if (coupon) {
        const v = await validateCoupon(ctx.ownerId, coupon, amount, phone)
        if (!v.ok) return res.status(400).json({ error: `The coupon was refused: ${v.reason}`, code: `coupon_${v.reason}`, field: 'coupon_code' })
      }
      const r = await recordPurchase({ userId: ctx.ownerId, phone, name: str(b.name, 120) || null, amount, orderRef: ref || madeUpRef(randomUUID()), source: 'api', couponCode: coupon || null })
      if (r.points_balance === null) return res.status(500).json({ error: 'The purchase could not be recorded', code: 'not_recorded' })
      return res.status(200).json({ result: r })
    }
    const points = Math.trunc(Number(b.points))
    if (!Number.isFinite(points) || points === 0 || Math.abs(points) > 1e6) return res.status(400).json({ error: 'Enter the points to add or remove', code: 'invalid_points' })
    const account = await getOrCreateAccount(ctx.ownerId, phone, { name: str(b.name, 120) || null })
    const r = await applyPoints({ account, points, kind: 'adjust', note: str(b.note, 300) || null, createdBy: ctx.actorId })
    if (!r.ok) return res.status(r.reason === 'insufficient' ? 400 : 500).json({ error: r.reason === 'insufficient' ? 'Not enough points' : 'Could not update points', code: r.reason })
    return res.status(200).json({ balance: r.balance })
  } catch (e) {
    return dbFail(res, e, 'update loyalty')
  }
}
