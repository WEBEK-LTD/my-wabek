import type { NextApiRequest, NextApiResponse } from 'next'
import { rateLimitAsync, hitRateLimit } from '@/lib/middleware'
import { findCodeByCode, trackClick } from '@/lib/growth/referrals'
import { loadSettings } from '@/lib/growth/settings'
import { publicBrand, ipHash } from '@/lib/growth/public'
import { hasGrowthFeature } from '@/lib/growth/plan'
import { pickInstance } from '@/lib/growth/send'
import { textFor, isGrowthLang } from '@/lib/growth/messages'
import { renderTemplate, firstName } from '@/lib/growth/core/text'

const limiter = rateLimitAsync({ maxRequests: 60, windowMs: 60 * 1000 })

// GET /api/growth/public/ref/:code?lang= — referral landing data: the
// business, who invited, and the WhatsApp link with the prefilled message
// that carries the code (recorded when the friend sends it).
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  if (!(await limiter(req, res))) return
  res.setHeader('Cache-Control', 'private, no-store')
  const code = await findCodeByCode(String(req.query.code || ''))
  if (!code || !(await hasGrowthFeature(code.user_id, 'allow_referrals'))) return res.status(404).json({ error: 'Not found' })
  const settings = await loadSettings(code.user_id)
  if (!settings.referrals.enabled) return res.status(404).json({ error: 'Not found' })
  // One click per visitor per day.
  if (await hitRateLimit(`ref-click:${code.id}:${ipHash(req)}`, 1, 86400)) await trackClick(code.id)

  // The number that sends the invitations.
  const inst = await pickInstance(code.user_id, settings.messaging.instance_id)
  const number = String(inst?.phone_number || '').replace(/\D/g, '')
  const qlang = String(req.query.lang || '').slice(0, 2)
  const lang = isGrowthLang(qlang) ? qlang : settings.messaging.default_language
  const brand = await publicBrand(code.user_id, settings)
  const message = renderTemplate(textFor('referral_friend_message', lang), { company: brand.company, code: code.code })
  return res.status(200).json({
    brand, code: code.code, referrer: firstName(code.name) || null,
    friend_points: settings.referrals.friend_points,
    whatsapp_url: number ? `https://wa.me/${number}?text=${encodeURIComponent(message)}` : null,
  })
}
