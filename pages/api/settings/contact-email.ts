import { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { magicLinkAllowed, resolveWixCaller } from '@/lib/wix-auth'
import { hitRateLimit } from '@/lib/middleware'
import { createPendingOtp, verifyPendingOtp } from '@/lib/otp'
import { isPlaceholderEmail, sendEmail } from '@/lib/email'
import { formatEmailDuration, getUserEmailLang, renderEmail } from '@/lib/email-templates'

const MINUTES = 15
const EMAIL = /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]{2,}$/

// Where e-mails of an account made by the Wix app go (its own address receives nothing).
//   GET  → { needed, email: the confirmed address or null }
//   POST { email } sends a code to it; POST { email, code } saves it.
// Only the owner: signed in, or in the Wix app as the owner of the site.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const caller = await resolveWixCaller(req, res)
  if (!caller) return
  const { userId } = caller
  const owner = caller.via === 'wix' ? await magicLinkAllowed(userId, caller.wix!) : !caller.session?.actualUserId

  const db = supabaseAdmin()
  const { data: user, error } = await db.from('users').select('email, name, contact_email').eq('id', userId).maybeSingle()
  if (error || !user) return res.status(500).json({ error: 'Could not load the address', code: 'server_error' })
  const needed = owner && isPlaceholderEmail(user.email)
  if (req.method === 'GET') return res.status(200).json({ needed, email: needed ? user.contact_email || null : null })
  if (!needed) return res.status(403).json({ error: 'Only the owner of an account made by the Wix app can set this address', code: 'owner_only' })

  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : ''
  if (!EMAIL.test(email) || email.length > 200 || isPlaceholderEmail(email)) return res.status(400).json({ error: 'Enter a valid email address', code: 'invalid_email' })

  if (req.body?.code !== undefined) {
    const r = await verifyPendingOtp({ userId, purpose: 'contact_email', otp: req.body.code, phone: email })
    if (!r.ok) return res.status(400).json({ error: r.error, code: `code_${r.reason}` })
    const { error: failed } = await db.from('users').update({ contact_email: email, updated_at: new Date().toISOString() }).eq('id', userId)
    if (failed) return res.status(500).json({ error: 'Could not save the address', code: 'server_error' })
    return res.status(200).json({ needed, email })
  }

  if (!(await hitRateLimit(`contact-email:${userId}`, 5, 15 * 60))) return res.status(429).json({ error: 'Too many codes requested. Please try again later.', code: 'rate_limited' })
  try {
    const code = await createPendingOtp({ userId, phone: email, purpose: 'contact_email', expiryMinutes: MINUTES })
    const lang = await getUserEmailLang(userId)
    const mail = await renderEmail('verification_code', lang, { name: user.name || '', code, expires_in: formatEmailDuration(MINUTES, 'minute', lang) })
    if (!(await sendEmail({ to: email, subject: mail.subject, html: mail.html, text: mail.text }))) throw new Error('not sent')
  } catch (e) {
    console.error('[contact-email] code not sent:', (e as Error)?.message)
    return res.status(503).json({ error: 'Could not send the code by email', code: 'email_unavailable' })
  }
  return res.status(200).json({ sent: true })
}
