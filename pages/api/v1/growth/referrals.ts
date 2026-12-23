import type { NextApiRequest, NextApiResponse } from 'next'
import { v1Growth } from '@/lib/growth/v1'
import { getOrCreateCode, referralLink, registerReferral } from '@/lib/growth/referrals'
import { loadSettings } from '@/lib/growth/settings'
import { digits } from '@/lib/growth/core/loyalty-core'
import { apiRecordAccess, OUT_OF_SCOPE, recipientOutOfScope } from '@/lib/governance/scope'

// GET  /api/v1/growth/referrals?phone=&name=  — the customer's referral code and link (created on first call) (contacts:read)
// POST /api/v1/growth/referrals               — { code, phone, name? } a friend signed up with a code (contacts:write)
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const g = await v1Growth(req, res, { feature: 'allow_referrals', permission: req.method === 'GET' ? 'contacts:read' : 'contacts:write', methods: ['GET', 'POST'] })
  if (!g) return
  if (req.method === 'GET') {
    const phone = digits(req.query.phone)
    if (phone.length < 7) return res.status(400).json({ error: 'phone required' })
    if (await recipientOutOfScope(await apiRecordAccess(g.auth), { phone })) return res.status(404).json(OUT_OF_SCOPE)
    const c = await getOrCreateCode(g.auth.userId, phone, { name: typeof req.query.name === 'string' ? req.query.name.slice(0, 120) : null })
    return res.status(200).json({ code: c.code, link: referralLink(c.code), clicks: c.clicks, signups: c.signups, conversions: c.conversions, points_earned: c.points_earned })
  }
  const settings = await loadSettings(g.auth.userId)
  const code = typeof g.body.code === 'string' ? g.body.code : ''
  if (!code) return res.status(400).json({ error: 'code required' })
  const r = await registerReferral({ userId: g.auth.userId, settings, code, friendPhone: String(g.body.phone || ''), friendName: typeof g.body.name === 'string' ? g.body.name.slice(0, 120) : null })
  if (!r.ok) return res.status(r.reason === 'failed' ? 500 : 422).json({ ok: false, reason: r.reason })
  return res.status(201).json({ ok: true, referral_id: r.referralId })
}
