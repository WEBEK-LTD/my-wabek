import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { growthGuard, dbFail, enteredPhone, pageRange, str } from '@/lib/growth/api'
import { getOrCreateCode, inviteText, referralLink } from '@/lib/growth/referrals'
import { customerLang, loadSettings } from '@/lib/growth/settings'
import { sendGrowthMessage, findContact } from '@/lib/growth/send'
import { escapeFilterValue, phoneSearch } from '@/lib/security'
import { CUSTOMER_NOT_OPEN, customerRowsInAccess, recipientOutOfScope, recordAccess } from '@/lib/governance/scope'

// GET  /api/growth/referrals?q=&page=&limit=&refs= — totals of all links, a page of the leaderboard, the latest `refs` referrals
// POST /api/growth/referrals — { phone, name?, send? } create a customer's code (and WhatsApp it)
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await growthGuard(req, res, { feature: 'allow_referrals' })
  if (!ctx) return
  const db = supabaseAdmin()
  try {
    const access = await recordAccess(ctx.user)
    if (req.method === 'POST') {
      const b = (req.body || {}) as Record<string, unknown>
      const phone = await enteredPhone(ctx.ownerId, b.phone)
      if (phone.length < 7) return res.status(400).json({ error: 'Enter a valid phone number with country code', code: 'invalid_phone' })
      if (await recipientOutOfScope(access, { phone })) return res.status(400).json(CUSTOMER_NOT_OPEN)
      const contact = await findContact(ctx.ownerId, phone)
      const code = await getOrCreateCode(ctx.ownerId, phone, { name: str(b.name, 120) || contact?.name || null, contactId: contact?.id || null })
      let sent: boolean | null = null
      let sendError: string | null = null
      if (b.send) {
        const settings = await loadSettings(ctx.ownerId)
        const r = await sendGrowthMessage({ userId: ctx.ownerId, phone, text: await inviteText(ctx.ownerId, settings, code, customerLang(settings, contact?.variables)), settings, contactId: contact?.id, kind: 'referral_invite' })
        sent = r.ok
        sendError = r.ok ? null : (r.code || 'send_failed')
      }
      return res.status(201).json({ code: { ...code, link: referralLink(code.code) }, sent, send_error: sendError })
    }
    const search = str(req.query.q, 60), [from, to] = pageRange(req)
    const refsWanted = Math.min(300, Math.max(1, Math.floor(Number(req.query.refs)) || 100))
    const matching = (cols: string, opts?: { count: 'exact'; head: true }) => {
      const q = db.from('referral_codes').select(cols, opts).eq('user_id', ctx.ownerId)
      if (!search) return q
      const v = escapeFilterValue(search), phone = phoneSearch(search)
      return q.or(`name.ilike.%${v}%,code.ilike.%${v}%${phone && `,phone.ilike.%${phone}%`}`)
    }
    const ranked = () => matching('*').order('conversions', { ascending: false }).order('signups', { ascending: false }).order('created_at', { ascending: false }).order('id')
    const latest = () => db.from('referrals').select('id, friend_phone, friend_name, status, order_amount, referrer_points, created_at, converted_at, code:referral_codes(code, name, phone, contact_id)', { count: 'exact' })
      .eq('user_id', ctx.ownerId).order('created_at', { ascending: false }).order('id')
    type Code = { id: string; code: string; phone: string; contact_id: string | null; clicks: number; signups: number; conversions: number; points_earned: number; revenue: number }
    type Ref = { code: { code: string; name: string | null; phone: string; contact_id: string | null } | null }
    const shown = (rows: Ref[]) => rows.map(({ code, ...r }) => ({ ...r, code: code && { code: code.code, name: code.name, phone: code.phone } }))
    const withLink = (rows: Code[]) => rows.map(x => ({ ...x, link: referralLink(x.code) }))

    if (access.limited) {
      // Codes have no owner of their own: the customer's decides.
      const [codes, refs] = await Promise.all([ranked().limit(1000), latest().limit(1000)])
      const error = codes.error || refs.error
      if (error) throw error
      const c = await customerRowsInAccess(access, (codes.data || []) as unknown as Code[])
      const own = await customerRowsInAccess(access, ((refs.data || []) as unknown as Ref[]).map(row => ({ row, contact_id: row.code?.contact_id, phone: row.code?.phone })))
      const sum = (k: 'clicks' | 'signups' | 'conversions' | 'points_earned' | 'revenue') => c.reduce((s, x) => s + Number(x[k] || 0), 0)
      return res.status(200).json({
        stats: { codes: c.length, clicks: sum('clicks'), signups: sum('signups'), conversions: sum('conversions'), points: sum('points_earned'), revenue: sum('revenue') },
        leaderboard: withLink(c.slice(from, to + 1)), total: c.length, referrals: shown(own.slice(0, refsWanted).map(x => x.row)), referrals_total: own.length,
      })
    }
    const [totals, codes, count, refs] = await Promise.all([
      db.rpc('referral_totals', { p_user: ctx.ownerId }), ranked().range(from, to), matching('id', { count: 'exact', head: true }), latest().limit(refsWanted),
    ])
    const error = totals.error || codes.error || count.error || refs.error
    if (error) throw error
    const s = totals.data[0]
    return res.status(200).json({
      stats: { codes: s.codes, clicks: s.clicks, signups: s.signups, conversions: s.conversions, points: s.points, revenue: Number(s.revenue) },
      leaderboard: withLink((codes.data || []) as unknown as Code[]), total: count.count || 0,
      referrals: shown((refs.data || []) as unknown as Ref[]), referrals_total: refs.count || 0,
    })
  } catch (e) {
    return dbFail(res, e, 'load referrals')
  }
}
