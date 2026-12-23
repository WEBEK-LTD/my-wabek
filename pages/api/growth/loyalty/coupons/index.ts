import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { growthGuard, dbFail, pageRange } from '@/lib/growth/api'
import { underLimit } from '@/lib/growth/plan'
import { couponFields } from '@/lib/growth/validate'

// GET  /api/growth/loyalty/coupons?source=manual|all&page=&limit= — coupon codes, the newest first
// POST /api/growth/loyalty/coupons                               — create a code
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await growthGuard(req, res, { feature: 'allow_loyalty' })
  if (!ctx) return
  const db = supabaseAdmin()
  const activeCodes = () => db.from('coupons').select('id', { count: 'exact', head: true }).eq('user_id', ctx.ownerId).eq('source', 'manual').eq('is_active', true)
  try {
    if (req.method === 'GET') {
      const matching = (cols: string, opts?: { count: 'exact'; head: true }) => {
        const q = db.from('coupons').select(cols, opts).eq('user_id', ctx.ownerId)
        return req.query.source === 'all' ? q : q.eq('source', 'manual')
      }
      const [list, count, active] = await Promise.all([
        matching('*').order('created_at', { ascending: false }).order('id').range(...pageRange(req)),
        matching('id', { count: 'exact', head: true }),
        activeCodes(),
      ])
      const error = list.error || count.error || active.error
      if (error) throw error
      return res.status(200).json({ coupons: list.data || [], total: count.count || 0, active: active.count || 0, limit: ctx.plan!.limits.max_coupons })
    }
    const f = couponFields(req.body || {})
    if ('error' in f) return res.status(400).json(f)
    const { count } = await activeCodes()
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
