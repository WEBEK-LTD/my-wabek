import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { growthGuard, dbFail } from '@/lib/growth/api'

// GET /api/growth/loyalty/overview — program totals + latest ledger entries.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await growthGuard(req, res, { feature: 'allow_loyalty' })
  if (!ctx) return
  const db = supabaseAdmin()
  const since = new Date(Date.now() - 30 * 86_400_000).toISOString()
  try {
    const [totals, recent, coupons] = await Promise.all([
      db.rpc('loyalty_totals', { p_user: ctx.ownerId, p_since: since }),
      db.from('loyalty_transactions').select('id, kind, points, order_ref, amount, note, created_at, account:loyalty_accounts(phone, name)').eq('user_id', ctx.ownerId).order('created_at', { ascending: false }).limit(25),
      db.from('coupons').select('id', { count: 'exact', head: true }).eq('user_id', ctx.ownerId).eq('is_active', true).eq('source', 'manual'),
    ])
    const error = totals.error || recent.error || coupons.error
    if (error) throw error
    const s = totals.data[0]
    return res.status(200).json({
      stats: {
        members: s.members,
        outstanding: s.outstanding,
        issued_30d: s.issued,
        redeemed_30d: s.redeemed,
        active_coupons: coupons.count || 0,
        coupon_uses_30d: s.coupon_uses,
        coupon_discount_30d: Number(s.coupon_discount),
      },
      recent: recent.data || [],
    })
  } catch (e) {
    return dbFail(res, e, 'load loyalty overview')
  }
}
