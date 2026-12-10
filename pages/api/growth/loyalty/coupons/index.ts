import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { growthGuard, dbFail } from '@/lib/growth/api'
import { underLimit } from '@/lib/growth/plan'
import { couponFields } from '@/lib/growth/validate'

// GET  /api/growth/loyalty/coupons?source=manual|all — coupon codes
// POST /api/growth/loyalty/coupons                  — create a code
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await growthGuard(req, res, { feature: 'allow_loyalty' })
  if (!ctx) return
  const db = supabaseAdmin()
  try {
    if (req.method === 'GET') {
      let q = db.from('coupons').select('*').eq('user_id', ctx.ownerId).order('created_at', { ascending: false }).limit(300)
      if (req.query.source !== 'all') q = q.eq('source', 'manual')
      const { data, error } = await q
      if (error) throw error
      return res.status(200).json({ coupons: data || [], limit: ctx.plan!.limits.max_coupons })
    }
    const f = couponFields(req.body || {})
    if ('error' in f) return res.status(400).json(f)
    const { count } = await db.from('coupons').select('id', { count: 'exact', head: true }).eq('user_id', ctx.ownerId).eq('source', 'manual').eq('is_active', true)
    const limit = ctx.plan!.limits.max_coupons
    if (!underLimit(limit, count || 0)) return res.status(403).json({ error: `Your plan allows ${limit} active coupon codes.`, code: 'plan_limit', limit, upgrade_required: true })
    const { data, error } = await db.from('coupons').insert({ user_id: ctx.ownerId, ...f, source: 'manual' }).select('*').single()
    if (error) {
      if (error.code === '23505') return res.status(409).json({ error: 'This code already exists', code: 'code_taken' })
      throw error
    }
    return res.status(201).json({ coupon: data })
  } catch (e) {
    return dbFail(res, e, 'save coupon')
  }
}
