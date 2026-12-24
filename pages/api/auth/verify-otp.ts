import { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { ACCOUNT_SUSPENDED_ERROR, issueSession } from '@/lib/auth'
import { isLoginSuspended } from '@/lib/account-state'
import { authRateLimitAsync, hitRateLimit, logAction, getClientIp } from '@/lib/middleware'
import { findSignupAttempt, verifyPendingOtp } from '@/lib/otp'
import { insertCodedNotification } from '@/lib/notification-codes'
import { clearSecondFactorTicket, getDeviceName, trustDevice as trustThisDevice } from '@/lib/auth-flows'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
// Only purposes that may result in a session. (phone_change codes are
// verified by /api/settings/profile and must never log anyone in.)
const PURPOSES = ['login', 'registration'] as const
const INVALID_CODE = 'Invalid or expired verification code'
const EXHAUSTED = 'Too many attempts. Request a new code.'
// Every failed check takes at least this long, so a wrong code, a code that
// doesn't exist and an id with no account can't be told apart by timing.
const MIN_FAIL_MS = 400

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (!(await authRateLimitAsync(req, res))) return

  const { userId: givenId, otp, purpose = 'login', trustDevice, deviceFingerprint } = req.body || {}
  if (typeof givenId !== 'string' || !UUID_RE.test(givenId) || !otp) {
    return res.status(400).json({ error: 'userId and otp required' })
  }
  if (!(PURPOSES as readonly string[]).includes(purpose)) {
    return res.status(400).json({ error: 'Invalid purpose' })
  }

  if (!(await hitRateLimit(`otp-verify:${givenId}`, 10, 15 * 60))) {
    return res.status(429).json({ error: 'Too many attempts. Please try again later.', code: 'rate_limited' })
  }

  try {
    const db = supabaseAdmin()
    const ip = getClientIp(req)

    // A wrong, expired or unknown code all get the same answer: sign-up answers
    // with an id that matches no account when the email is already registered,
    // and this endpoint must not tell the two apart — the same status, codes
    // and attempt count (verifyPendingOtp counts guesses for ids without a
    // code too, so they also lock after 5 with "request a new code").
    const started = Date.now()
    const failed = async (exhausted: boolean) => {
      await sleep(MIN_FAIL_MS - (Date.now() - started))
      return res.status(400).json(exhausted
        ? { error: EXHAUSTED, code: 'otp_exhausted' }
        : { error: INVALID_CODE, code: 'otp_invalid' })
    }
    // Signing up again with another password has an id of its own (register.ts).
    const again = purpose === 'registration' ? await findSignupAttempt(givenId) : null
    const userId = again?.userId || givenId
    const result = await verifyPendingOtp({ userId: givenId, purpose, otp, attempt: !!again })
    if (!result.ok) {
      await logAction({ userId, action: 'otp_failed', ipAddress: ip })
      return failed(result.reason === 'exhausted')
    }

    const { data: user } = await db.from('users').select('*').eq('id', userId).maybeSingle()
    // An address confirmed in the meantime keeps its password: this code is worth nothing any more.
    if (!user || (again && user.is_verified)) return failed(false)
    if (await isLoginSuspended(user)) return res.status(403).json(ACCOUNT_SUSPENDED_ERROR)

    if (purpose === 'registration') {
      // The code proves the address, so what this person typed counts, not what
      // somebody typed before them.
      const typed = again ? again.attempt.signup : null
      let confirm = db.from('users')
        .update({ is_verified: true, ...(typed ? { password_hash: typed.password_hash, name: typed.name, phone: typed.phone, failed_login_attempts: 0, locked_until: null } : {}) })
        .eq('id', userId)
      if (typed) confirm = confirm.eq('is_verified', false)
      const { data: confirmed, error: confirmErr } = await confirm.select('id')
      if (confirmErr) throw confirmErr
      if (!confirmed?.length) return failed(false)
      if (typed) Object.assign(user, { name: typed.name, phone: typed.phone })
      // Codes of other attempts for this address end here.
      await db.from('otp_pending').update({ is_used: true }).eq('user_id', userId).eq('purpose', 'registration').eq('is_used', false)
      // Welcome email (template 'welcome', editable in Admin → Email → Templates). Best-effort.
      if (!user.is_verified && user.email) {
        try {
          const { renderEmail } = await import('@/lib/email-templates')
          const { sendEmail } = await import('@/lib/email')
          const lang = ['en', 'ar', 'fr', 'tr'].includes(String(user.language)) ? String(user.language) : 'en'
          const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://waabek.com'
          const mail = await renderEmail('welcome', lang as 'en', { name: user.name || '', url: `${appUrl}/dashboard` })
          await sendEmail({ to: user.email, subject: mail.subject, html: mail.html, text: mail.text })
        } catch (e) {
          console.error('[verify-otp] welcome email failed:', e instanceof Error ? e.message : e)
        }
      }
    }

    await db.from('users').update({
      last_login_at: new Date().toISOString(),
      last_login_ip: ip,
      last_login_device: getDeviceName(req),
      failed_login_attempts: 0,
    }).eq('id', userId)

    await logAction({ userId, action: 'otp_verified', ipAddress: ip })

    // Browsers get an HttpOnly device cookie; the mobile app sends its install id.
    if (trustDevice === true) await trustThisDevice(req, res, userId, deviceFingerprint)

    // Security alert for the person who logged in (a team member's own id, never the owner's).
    await insertCodedNotification({
      userId,
      type: 'success',
      code: 'login_verified',
      params: { device: getDeviceName(req), ip },
      title: 'New login verified',
      body: `Login from ${getDeviceName(req)} (${ip})`,
      link: '/dashboard/settings',
    })

    // The magic-link "resend code" permit is no longer needed.
    if (purpose === 'login') clearSecondFactorTicket(res)

    const token = await issueSession(res, user, { req, method: 'otp' })
    return res.status(200).json({
      success: true,
      user: { id: user.id, email: user.email, name: user.name, role: user.role, plan_id: user.plan_id, sub_account_of: user.sub_account_of || null },
      token,
    })
  } catch (err) {
    console.error('[verify-otp] error:', err)
    return res.status(500).json({ error: 'Verification failed' })
  }
}
