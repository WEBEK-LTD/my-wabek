import { NextApiRequest, NextApiResponse } from 'next'
import { requireAuth, hashPassword, comparePassword, bumpTokenVersion, issueSession } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { hitRateLimit } from '@/lib/middleware'
import { createPendingOtp, verifyPendingOtp, type PendingOtpPurpose } from '@/lib/otp'
import { sendEmail } from '@/lib/email'
import { renderEmail, getUserEmailLang, formatEmailDuration } from '@/lib/email-templates'

// Accounts created with Google / GitHub / Facebook have no password
// (password_hash ''). They set one after proving the email address with a
// code (purpose 'set_password' — /api/auth/verify-otp never accepts it for a
// sign-in).
const SET_PASSWORD_PURPOSE = 'set_password' as unknown as PendingOtpPurpose
const CODE_TTL_MINUTES = 10

//   PUT  { current_password, new_password }     change the password
//   POST { action: 'send_code' }                no password yet: email a code
//   PUT  { email_code, new_password }           no password yet: set it
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'PUT' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const user = await requireAuth(req, res)
  if (!user) return
  const db = supabaseAdmin()
  // The logged-in person (a team member changes THEIR password, not the owner's).
  const selfId = user.actualUserId || user.userId

  const { data: dbUser, error: userErr } = await db.from('users').select('id, email, name, role, password_hash, sub_account_of').eq('id', selfId).maybeSingle()
  if (userErr) {
    console.error('[settings/password] lookup failed:', userErr.message)
    return res.status(500).json({ error: 'Could not update password', code: 'server_error' })
  }
  if (!dbUser) return res.status(404).json({ error: 'User not found', code: 'not_found' })
  const hasPassword = !!dbUser.password_hash

  if (req.method === 'POST') {
    if (req.body?.action !== 'send_code') return res.status(400).json({ error: 'Unknown action', code: 'invalid_input' })
    if (hasPassword) return res.status(400).json({ error: 'You already have a password', code: 'password_already_set' })
    if (!(await hitRateLimit(`pwset-code:${selfId}`, 3, 15 * 60))) {
      return res.status(429).json({ error: 'Too many codes requested. Please try again later.', code: 'rate_limited' })
    }
    let code: string
    try {
      code = await createPendingOtp({ userId: selfId, phone: null, purpose: SET_PASSWORD_PURPOSE, expiryMinutes: CODE_TTL_MINUTES })
    } catch {
      return res.status(500).json({ error: 'Could not send the code', code: 'server_error' })
    }
    try {
      const lang = await getUserEmailLang(selfId)
      const mail = await renderEmail('verification_code', lang, {
        name: dbUser.name || '',
        code,
        expires_in: formatEmailDuration(CODE_TTL_MINUTES, 'minute', lang),
      })
      const sent = await sendEmail({ to: dbUser.email, subject: mail.subject, html: mail.html, text: mail.text })
      if (!sent) return res.status(503).json({ error: 'Could not send the code by email', code: 'email_unavailable' })
    } catch (e) {
      console.error('[settings/password] code email failed:', e instanceof Error ? e.message : e)
      return res.status(503).json({ error: 'Could not send the code by email', code: 'email_unavailable' })
    }
    return res.status(200).json({ sent: true })
  }

  // Accept both snake_case and camelCase field names (the settings page sends camelCase).
  const body = req.body || {}
  const current_password = body.current_password ?? body.currentPassword
  const new_password = body.new_password ?? body.newPassword
  const email_code = body.email_code ?? body.emailCode
  if (typeof new_password !== 'string' || !new_password) {
    return res.status(400).json({ error: 'New password required', code: 'invalid_input' })
  }
  if (new_password.length < 8) return res.status(400).json({ error: 'New password must be at least 8 characters', code: 'password_too_short' })
  if (new_password.length > 256) return res.status(400).json({ error: 'New password is too long', code: 'password_too_long' })

  if (!(await hitRateLimit(`pwchange:${selfId}`, 5, 15 * 60))) {
    return res.status(429).json({ error: 'Too many attempts. Please try again later.', code: 'rate_limited' })
  }

  if (hasPassword) {
    if (typeof current_password !== 'string' || !current_password) {
      return res.status(400).json({ error: 'Both passwords required', code: 'invalid_input' })
    }
    const valid = await comparePassword(current_password, dbUser.password_hash)
    // 400, not 401: a wrong password in the form is not an expired session
    // (the dashboard treats every 401 as "log out").
    if (!valid) return res.status(400).json({ error: 'Current password is incorrect', code: 'wrong_password' })
  } else {
    if (typeof email_code !== 'string' || !email_code.trim()) {
      return res.status(400).json({ error: 'Verification code required', code: 'email_code_required' })
    }
    const check = await verifyPendingOtp({ userId: selfId, purpose: SET_PASSWORD_PURPOSE, otp: email_code })
    if (!check.ok) return res.status(400).json({ error: check.error, code: 'invalid_code' })
  }

  const newHash = await hashPassword(new_password)
  const { error } = await db.from('users').update({ password_hash: newHash, updated_at: new Date().toISOString() }).eq('id', selfId)
  if (error) {
    console.error('[settings/password] update failed:', error.message)
    return res.status(500).json({ error: 'Could not update password', code: 'server_error' })
  }

  // Sign out every other session, then give this one a fresh token.
  const tv = await bumpTokenVersion(selfId)
  await issueSession(res, { ...dbUser, token_version: tv ?? 0 }, { req, method: 'password_change', ws: user.ws })
  return res.status(200).json({ success: true, password_set: !hasPassword })
}
