import { NextApiRequest, NextApiResponse } from 'next'
import { requireAdmin } from '@/lib/auth'
import { getClientIp, logAction } from '@/lib/middleware'
import { maskPhone } from '@/lib/governance/privacy-logic'
import { deliverOtpWhatsApp } from '@/lib/otp-sender'
import { clearSettingsCache } from '@/lib/settings'

const TEST_CODE = '123456'

// POST { phone } → sends the test code the way real codes are sent, and says what happened.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).end()
  const admin = await requireAdmin(req, res)
  if (!admin) return

  const raw = req.body?.phone
  if (!raw) return res.status(400).json({ error: 'phone is required' })
  const phone = typeof raw === 'string' ? raw.replace(/[\s()-]/g, '') : ''
  if (!/^\+?[0-9]{6,15}$/.test(phone)) return res.status(400).json({ error: 'Invalid phone number' })

  clearSettingsCache() // the number and template just saved
  const r = await deliverOtpWhatsApp(phone, `🔐 *WABEK*\n\nTest code: *${TEST_CODE}*`, TEST_CODE)
  if (r.reason === 'not_set') return res.status(400).json({ error: 'No OTP instance configured. Choose one in Settings → Security & OTP.' })
  if (r.reason === 'not_connected') return res.status(400).json({ error: 'The configured OTP instance is not connected' })
  await logAction({ userId: admin.userId, action: 'admin_otp_test', resource: 'system_settings', details: { to: maskPhone(phone), sent: r.sent }, ipAddress: getClientIp(req) })

  return res.status(200).json({
    success: r.sent,
    provider: r.provider,
    messageId: r.messageId,
    ...(r.sent ? {} : { error: r.error || r.reason }),
    ...(r.template ? {
      templateName: r.template.name,
      testCode: TEST_CODE,
      usedTemplateName: r.template.usedTemplateName,
      usedLanguage: r.template.usedLanguage,
      usedComponents: r.template.usedComponents,
      attempts: r.template.attempts,
    } : {}),
  })
}
