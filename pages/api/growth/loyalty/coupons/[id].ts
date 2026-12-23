import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { growthGuard, dbFail, idParam } from '@/lib/growth/api'
import { couponFields } from '@/lib/growth/validate'
import { couponLimitReached } from '@/lib/growth/plan-coupons'

// GET    /api/growth/loyalty/coupons/:id — coupon + its latest uses
// PUT    /api/growth/loyalty/coupons/:id — edit / { is_active }
// DELETE /api/growth/loyalty/coupons/:id
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!['GET', 'PUT', 'DELETE'].includes(String(req.method))) return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await growthGuard(req, res, { feature: 'allow_loyalty' })
  if (!ctx) return
  const id = idParam(req)
  if (!id) return res.status(400).json({ error: 'Invalid id' })
  const db = supabaseAdmin()
  try {
    if (req.method === 'GET') {
      const { data: coupon } = await db.from('coupons').select('*').eq('id', id).eq('user_id', ctx.ownerId).maybeSingle()
      if (!coupon) return res.status(404).json({ error: 'Coupon not found' })
      const { data: uses } = await db.from('coupon_redemptions').select('*').eq('coupon_id', id).order('created_at', { ascending: false }).limit(100)
      return res.status(200).json({ coupon, uses: uses || [] })
    }
    if (req.method === 'DELETE') {
      const { error } = await db.from('coupons').delete().eq('id', id).eq('user_id', ctx.ownerId)
      if (error) throw error
      return res.status(200).json({ ok: true })
    }
    const body = req.body || {}
    const onlyToggle = Object.keys(body).length === 1 && typeof body.is_active === 'boolean'
    const f = onlyToggle ? { is_active: body.is_active } : couponFields(body)
    if ('error' in f) return res.status(400).json(f)
    if (f.is_active) {
      // Taking a paused code up again counts like a new one.
      const { data: before, error } = await db.from('coupons').select('is_active, source').eq('id', id).eq('user_id', ctx.ownerId).maybeSingle()
      if (error) throw error
      const full = before && !before.is_active && before.source === 'manual' && await couponLimitReached(ctx.ownerId, ctx.plan!)
      if (full) return res.status(403).json(full)
    }
    const { data, error } = await db.from('coupons').update({ ...f, updated_at: new Date().toISOString() }).eq('id', id).eq('user_id', ctx.ownerId).select('*').maybeSingle()
    if (error) {
      if (error.code === '23505') return res.status(409).json({ error: 'This code already exists', code: 'code_taken' })
      throw error
    }
    if (!data) return res.status(404).json({ error: 'Coupon not found' })
    return res.status(200).json({ coupon: data })
  } catch (e) {
    return dbFail(res, e, 'update coupon')
  }
}
