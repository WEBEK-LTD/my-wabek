import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { growthGuard, dbFail } from '@/lib/growth/api'
import { shownEntry } from '@/lib/growth/core/loyalty-core'
import { customerRowsInAccess, recordAccess } from '@/lib/governance/scope'

// GET /api/growth/loyalty/overview — program totals + latest ledger entries.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await growthGuard(req, res, { feature: 'allow_loyalty' })
  if (!ctx) return
  const db = supabaseAdmin()
  const since = new Date(Date.now() - 30 * 86_400_000).toISOString()
  try {
    const access = await recordAccess(ctx.user)
    const [totals, recent, coupons] = await Promise.all([
      db.rpc('loyalty_totals', { p_user: ctx.ownerId, p_since: since }),
      db.from('loyalty_transactions').select('id, kind, points, order_ref, amount, note, created_at, account:loyalty_accounts(contact_id, phone, name)').eq('user_id', ctx.ownerId).order('created_at', { ascending: false }).limit(access.limited ? 500 : 25),
      db.from('coupons').select('id', { count: 'exact', head: true }).eq('user_id', ctx.ownerId).eq('is_active', true).eq('source', 'manual'),
    ])
    const error = totals.error || recent.error || coupons.error
    if (error) throw error
    type Entry = { order_ref: string | null; note: string | null; account: { contact_id: string | null; phone: string | null; name: string | null } | null }
    const latest = ((recent.data || []) as unknown as Entry[]).map(r => ({ row: r, contact_id: r.account?.contact_id, phone: r.account?.phone }))
    const shown = (await customerRowsInAccess(access, latest)).slice(0, 25)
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
      recent: shown.map(({ row: { account, ...r } }) => ({ ...shownEntry(r), account: account && { phone: account.phone, name: account.name } })),
    })
  } catch (e) {
    return dbFail(res, e, 'load loyalty overview')
  }
}
