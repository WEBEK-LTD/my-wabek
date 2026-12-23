import { NextApiRequest, NextApiResponse } from 'next'
import { z } from 'zod'
import { supabaseAdmin } from '@/lib/supabase'
import { ACCOUNT_SUSPENDED_ERROR, comparePassword } from '@/lib/auth'
import { authRateLimitAsync, hitRateLimit, logAction, getClientIp } from '@/lib/middleware'
import { settingNumber } from '@/lib/settings'
import { completeSignIn, maskEmail, requireSecondFactor, sendVerificationCode } from '@/lib/auth-flows'
import { maintenanceError, maintenanceOn } from '@/lib/maintenance'
import { pickLang } from '@/lib/impersonation/policy'

const schema = z.object({
  email: z.string().email().max(254),
  password: z.string().min(1).max(256),
  // The mobile app's per-install id (used for "trust this device"). Browsers
  // use an HttpOnly cookie instead and anything they send here is ignored.
  deviceFingerprint: z.string().max(128).optional(),
  /** 'email': send the two-step code by email instead of WhatsApp. */
  code_by: z.enum(['email']).optional(),
})

const RATE_WINDOW_MINUTES = 15
const GENERIC_INVALID = 'Invalid email or password'

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

const lockedMinutes = (lockedUntil: string) => Math.max(1, Math.ceil((new Date(lockedUntil).getTime() - Date.now()) / 60000))

function lockedMessage(lockedUntil: string): string {
  return `Account temporarily locked. Try again in ${lockedMinutes(lockedUntil)} minutes.`
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (!(await authRateLimitAsync(req, res))) return

  try {
    const body = schema.parse(req.body)
    const email = body.email.toLowerCase().trim()
    const db = supabaseAdmin()
    const ip = getClientIp(req)

    // Throttle guessing per (account, IP) and per account across all IPs.
    // Applied before the account is looked up, so it reveals nothing.
    const maxAttempts = await settingNumber('max_login_attempts')
    const [perPair, perAccount] = await Promise.all([
      hitRateLimit(`login:${email}:${ip}`, Math.max(10, maxAttempts + 2), RATE_WINDOW_MINUTES * 60),
      hitRateLimit(`login:${email}`, 30, RATE_WINDOW_MINUTES * 60),
    ])
    if (!perPair || !perAccount) {
      return res.status(429).json({ error: 'Too many login attempts. Please try again later.', code: 'rate_limited' })
    }

    const { data: user } = await db.from('users').select('*').eq('email', email).maybeSingle()

    // Always run bcrypt (dummy hash when the user doesn't exist) — no timing oracle.
    const valid = await comparePassword(body.password, user?.password_hash)

    // A locked account gets the same answer whether the password was right or
    // wrong — otherwise the lock would confirm a correct guess.
    if (user && user.locked_until && new Date(user.locked_until) > new Date()) {
      if (!valid) await logAction({ userId: user.id, action: 'login_failed', ipAddress: ip })
      return res.status(429).json({ error: lockedMessage(user.locked_until), code: 'login_locked', minutes: lockedMinutes(user.locked_until) })
    }

    if (!user || !valid) {
      if (user) {
        const lockExpired = !!user.locked_until
        const prev = lockExpired ? 0 : (user.failed_login_attempts || 0)
        const attempts = prev + 1
        const update: Record<string, unknown> = { failed_login_attempts: attempts }
        if (lockExpired) update.locked_until = null
        if (attempts >= maxAttempts) {
          update.locked_until = new Date(Date.now() + (await settingNumber('lockout_minutes')) * 60000).toISOString()
        }
        await db.from('users').update(update).eq('id', user.id)
        await logAction({ userId: user.id, action: 'login_failed', ipAddress: ip })
        // Progressive delay (captcha-ready counter lives in failed_login_attempts).
        await sleep(Math.min(250 * 2 ** Math.min(attempts - 1, 4), 3000))
      } else {
        await sleep(250)
      }
      return res.status(401).json({ error: GENERIC_INVALID })
    }

    // Password is correct — only now reveal account state.
    if (user.is_active === false) return res.status(403).json(ACCOUNT_SUSPENDED_ERROR)

    if (user.role !== 'admin' && await maintenanceOn()) return res.status(503).json(maintenanceError(pickLang(req.cookies?.wabek_lang, req.headers['accept-language'])))

    await db.from('users').update({ failed_login_attempts: 0, locked_until: null }).eq('id', user.id)

    // Email not verified yet (sign-up not completed): send a new code to the
    // email address. `codeSent` is false when nothing was sent (send limit
    // reached, or email unavailable) so the app doesn't claim a code is coming.
    if (!user.is_verified) {
      const sent = await sendVerificationCode(user, user.language)
      return res.status(403).json({
        error: 'Account not verified',
        requiresVerification: true,
        userId: user.id,
        method: 'email',
        email: maskEmail(user.email),
        codeSent: sent.sent,
      })
    }

    // Two-step verification (same step for OAuth and magic-link sign-ins).
    const second = await requireSecondFactor(req, user, { appDeviceId: body.deviceFingerprint, byEmail: body.code_by === 'email' })
    if (second) return res.status(second.status).json(second.body)

    const token = await completeSignIn(req, res, user)
    return res.status(200).json({
      success: true,
      user: { id: user.id, email: user.email, name: user.name, role: user.role, plan_id: user.plan_id, trial_ends_at: user.trial_ends_at, phone: user.phone, otp_mode: user.otp_mode, sub_account_of: user.sub_account_of || null },
      token,
    })
  } catch (err) {
    if (err instanceof z.ZodError) return res.status(400).json({ error: 'Invalid data' })
    console.error('[login] error:', err)
    return res.status(500).json({ error: 'Login failed' })
  }
}
