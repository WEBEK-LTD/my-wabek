import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { growthGuard, dbFail } from '@/lib/growth/api'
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
    const [members, balances, tx30, recent, coupons, redemptions] = await Promise.all([
      db.from('loyalty_accounts').select('id', { count: 'exact', head: true }).eq('user_id', ctx.ownerId),
      db.from('loyalty_accounts').select('points_balance').eq('user_id', ctx.ownerId).gt('points_balance', 0).limit(10000),
      db.from('loyalty_transactions').select('kind, points').eq('user_id', ctx.ownerId).gte('created_at', since).limit(10000),
      db.from('loyalty_transactions').select('id, kind, points, order_ref, amount, note, created_at, account:loyalty_accounts(contact_id, phone, name)').eq('user_id', ctx.ownerId).order('created_at', { ascending: false }).limit(access.limited ? 500 : 25),
      db.from('coupons').select('id', { count: 'exact', head: true }).eq('user_id', ctx.ownerId).eq('is_active', true).eq('source', 'manual'),
      db.from('coupon_redemptions').select('discount_amount').eq('user_id', ctx.ownerId).gte('created_at', since).limit(10000),
    ])
    if (members.error) throw members.error
    type Entry = { account: { contact_id: string | null; phone: string | null; name: string | null } | null }
    const latest = ((recent.data || []) as unknown as Entry[]).map(r => ({ row: r, contact_id: r.account?.contact_id, phone: r.account?.phone }))
    const shown = (await customerRowsInAccess(access, latest)).slice(0, 25)
    const t = tx30.data || []
    return res.status(200).json({
      stats: {
        members: members.count || 0,
        outstanding: (balances.data || []).reduce((s, r) => s + (Number(r.points_balance) || 0), 0),
        issued_30d: t.filter(x => x.points > 0).reduce((s, x) => s + x.points, 0),
        redeemed_30d: -t.filter(x => x.kind === 'redeem').reduce((s, x) => s + x.points, 0),
        active_coupons: coupons.count || 0,
        coupon_uses_30d: (redemptions.data || []).length,
        coupon_discount_30d: (redemptions.data || []).reduce((s, r) => s + (Number(r.discount_amount) || 0), 0),
      },
      recent: shown.map(({ row: { account, ...r } }) => ({ ...r, account: account && { phone: account.phone, name: account.name } })),
    })
  } catch (e) {
    return dbFail(res, e, 'load loyalty overview')
  }
}
