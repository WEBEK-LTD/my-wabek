import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { growthGuard, dbFail, str } from '@/lib/growth/api'
import { getOrCreateCode, inviteText, referralLink } from '@/lib/growth/referrals'
import { loadSettings } from '@/lib/growth/settings'
import { sendGrowthMessage, findContact } from '@/lib/growth/send'
import { digits } from '@/lib/growth/core/loyalty-core'
import { CUSTOMER_NOT_OPEN, customerRowsInAccess, recipientOutOfScope, recordAccess } from '@/lib/governance/scope'

// GET  /api/growth/referrals — stats, leaderboard, latest referrals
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
      const phone = digits(b.phone)
      if (phone.length < 7) return res.status(400).json({ error: 'Enter a valid phone number with country code', code: 'invalid_phone' })
      if (await recipientOutOfScope(access, { phone })) return res.status(400).json(CUSTOMER_NOT_OPEN)
      const contact = await findContact(ctx.ownerId, phone)
      const code = await getOrCreateCode(ctx.ownerId, phone, { name: str(b.name, 120) || contact?.name || null, contactId: contact?.id || null })
      let sent: boolean | null = null
      let sendError: string | null = null
      if (b.send) {
        const settings = await loadSettings(ctx.ownerId)
        const r = await sendGrowthMessage({ userId: ctx.ownerId, phone, text: await inviteText(ctx.ownerId, settings, code), settings, contactId: contact?.id, kind: 'referral_invite' })
        sent = r.ok
        sendError = r.ok ? null : (r.code || 'send_failed')
      }
      return res.status(201).json({ code: { ...code, link: referralLink(code.code) }, sent, send_error: sendError })
    }
    const [codes, refs] = await Promise.all([
      db.from('referral_codes').select('*').eq('user_id', ctx.ownerId).order('conversions', { ascending: false }).order('signups', { ascending: false }).order('created_at', { ascending: false }).limit(200),
      db.from('referrals').select('id, friend_phone, friend_name, status, order_amount, referrer_points, created_at, converted_at, code:referral_codes(code, name, phone)').eq('user_id', ctx.ownerId).order('created_at', { ascending: false }).limit(100),
    ])
    if (codes.error) throw codes.error
    const c = await customerRowsInAccess(access, codes.data || [])
    const open = new Set(c.map(x => x.code))
    const r = (refs.data || []).filter(x => !access.limited || open.has((x.code as unknown as { code?: string } | null)?.code))
    return res.status(200).json({
      stats: {
        codes: c.length,
        clicks: c.reduce((s, x) => s + (x.clicks || 0), 0),
        signups: c.reduce((s, x) => s + (x.signups || 0), 0),
        conversions: c.reduce((s, x) => s + (x.conversions || 0), 0),
        points: c.reduce((s, x) => s + (x.points_earned || 0), 0),
        revenue: c.reduce((s, x) => s + Number(x.revenue || 0), 0),
      },
      leaderboard: c.map(x => ({ ...x, link: referralLink(x.code) })),
      referrals: r,
    })
  } catch (e) {
    return dbFail(res, e, 'load referrals')
  }
}
