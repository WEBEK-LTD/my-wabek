import { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { isLoginSuspended } from '@/lib/account-state'
import { authRateLimitAsync } from '@/lib/middleware'
import { findSignupAttempt, simulatePendingOtpSend } from '@/lib/otp'
import { hasSecondFactorTicket, sendLoginCode, sendVerificationCode } from '@/lib/auth-flows'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
// Registration answers take at least this long whether or not an email went
// out, so the answer for an id with no account looks like a real one.
const MIN_REGISTRATION_MS = 1500

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

/**
 * POST { userId, purpose } — send a new code for a sign-in or sign-up that is
 * waiting for one. Same per-account limit as every other send (5 codes per
 * 15 minutes, shared with signing in again) plus the per-IP auth limit.
 *
 *  - purpose "registration": the account-verification code, emailed. Any id
 *    gets the same answer ({ success, method: 'email', codeSent }) — sign-up
 *    hands out ids that match no account for already-registered emails.
 *  - purpose "login": a new two-step code after a magic link or a provider sign-in,
 *    which can't be repeated. Needs the permit cookie set for this account
 *    by magic-verify or oauth/callback (401 `otp_resend_expired` without it). Answers like a sign-in
 *    that asks for a code ({ requiresOtp, method, email | phone }).
 *    `by: 'email'` sends it to the email address instead of WhatsApp.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (!(await authRateLimitAsync(req, res))) return

  const { userId, purpose = 'registration', by } = req.body || {}
  if (typeof userId !== 'string' || !UUID_RE.test(userId)) return res.status(400).json({ error: 'userId required', code: 'invalid_input' })
  if (purpose !== 'registration' && purpose !== 'login') return res.status(400).json({ error: 'Invalid purpose', code: 'invalid_input' })

  const expired = { error: 'This sign-in has expired. Please sign in again.', code: 'otp_resend_expired' }
  if (purpose === 'login' && !hasSecondFactorTicket(req, userId)) return res.status(401).json(expired)

  try {
    const db = supabaseAdmin()

    if (purpose === 'login') {
      const { data: user } = await db.from('users')
        .select('id, email, name, role, phone, phone_verified, otp_mode, language, is_active, sub_account_of').eq('id', userId).maybeSingle()
      if (!user || await isLoginSuspended(user)) return res.status(401).json(expired)
      const r = await sendLoginCode(req, user, { byEmail: by === 'email' })
      return res.status(r.status).json(r.body)
    }

    const started = Date.now()
    const again = await findSignupAttempt(userId)
    const { data: user } = await db.from('users')
      .select('id, email, name, is_verified, is_active, language').eq('id', again?.userId || userId).maybeSingle()
    let codeSent: boolean
    if (user && user.is_verified === false && user.is_active !== false && user.email) {
      codeSent = (await sendVerificationCode(user, user.language, again?.attempt)).sent
    } else {
      // No account waiting for a code: count the send and reset the guess
      // counter exactly as a real send would.
      codeSent = await simulatePendingOtpSend(userId, 'registration')
    }
    await sleep(MIN_REGISTRATION_MS + Math.floor(Math.random() * 250) - (Date.now() - started))
    return res.status(200).json({ success: true, method: 'email', codeSent })
  } catch (err) {
    console.error('[resend-otp] error:', err)
    return res.status(500).json({ error: 'Could not send a new code' })
  }
}
