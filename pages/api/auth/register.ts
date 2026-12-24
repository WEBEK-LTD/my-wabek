import { NextApiRequest, NextApiResponse } from 'next'
import { z } from 'zod'
import { supabaseAdmin } from '@/lib/supabase'
import { comparePassword, createUserAccount, hashPassword } from '@/lib/auth'
import { authRateLimitAsync, hitRateLimit, logAction, getClientIp } from '@/lib/middleware'
import { getSetting } from '@/lib/settings'
import { maskEmail, placeholderUserId, sendPasswordResetLink, sendVerificationCode } from '@/lib/auth-flows'
import { simulatePendingOtpSend } from '@/lib/otp'
import { applyInvite, findInvite } from '@/lib/reseller-invites'
import { pickLang } from '@/lib/impersonation/policy'
import { onSignup } from '@/lib/platform-growth/hooks'
import { maintenanceError, maintenanceOn } from '@/lib/maintenance'
import { knownTimeZone } from '@/lib/timezones'
import { newPasswordProblem } from '@/lib/password-rule'

const schema = z.object({
  email: z.string().email().max(254),
  password: z.string().min(8).max(256),
  name: z.string().trim().min(2).max(100),
  phone: z.string().trim().regex(/^\+?[0-9 ()-]{6,24}$/).optional().or(z.literal('')),
  invite_code: z.string().trim().max(64).optional(),
  /** Language of the form (the phone app; browsers send the wabek_lang cookie). */
  language: z.string().max(5).optional(),
  /** Time zone of the device ("Asia/Riyadh"). */
  timezone: z.string().max(64).optional(),
})

/**
 * Sign-up. Every new account starts unverified and a 6-digit code is emailed
 * to the address; the account becomes usable once the code is entered
 * (POST /api/auth/verify-otp, purpose "registration") — the same
 * "unverified → verify code" step the apps already handle.
 *
 * The answer is the same whether or not the email is already registered, so
 * the form can't be used to find out who has an account. When it is
 * registered, the address's owner is emailed a password-reset link instead
 * (nothing about the existing account changes).
 *
 * An address that was never confirmed belongs to nobody yet: every attempt gets
 * a real code with an id of its own, and its password, name and phone count
 * once that code is entered.
 *
 * `invite_applied` (only with an invite_code): whether the code was valid.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (!(await authRateLimitAsync(req, res))) return
  if (!(await hitRateLimit(`register:${getClientIp(req)}`, 10, 60 * 60))) {
    return res.status(429).json({ error: 'Too many registrations from this network. Please try again later.', code: 'rate_limited' })
  }

  try {
    const body = schema.parse(req.body)
    const email = body.email.toLowerCase().trim()
    const db = supabaseAdmin()

    // Check if registration is allowed
    const allowReg = await getSetting('allow_registration', 'true')
    if (allowReg === 'false' || allowReg === false) {
      return res.status(403).json({ error: 'Registration is currently disabled', code: 'registration_disabled' })
    }
    if (await maintenanceOn()) return res.status(503).json(maintenanceError(pickLang(req.cookies?.wabek_lang, req.headers['accept-language'])))

    const weak = await newPasswordProblem(body.password)
    if (weak) return res.status(400).json(weak)

    const { invite } = body.invite_code ? await findInvite(db, body.invite_code) : { invite: null }
    let invited = !!invite

    const pending = (userId: string, codeSent: boolean) => res.status(201).json({
      success: true,
      requiresVerification: true,
      userId,
      method: 'email',
      email: maskEmail(email),
      codeSent,
      ...(body.invite_code ? { invite_applied: invited } : {}),
      message: 'Check your email for a verification code.',
    })

    const { data: existing } = await db.from('users')
      .select('id, email, name, password_hash, is_verified, is_active, language').eq('email', email).maybeSingle()
    if (existing) {
      // Sign-up that was started but never verified, retried by the person who
      // started it (same password): send them a new code.
      if (existing.is_verified === false && existing.is_active !== false && await comparePassword(body.password, existing.password_hash)) {
        const sent = await sendVerificationCode(existing, req.cookies?.wabek_lang || existing.language)
        return pending(existing.id, sent.sent)
      }
      const typedHash = await hashPassword(body.password) // same cost as a real sign-up
      const placeholderId = placeholderUserId(email, body.password)
      if (existing.is_verified === false && existing.is_active !== false) {
        // Never confirmed, another password: a code of its own. At most 10
        // e-mails an hour for one address, whatever password is typed.
        if (!(await hitRateLimit(`signup-again:${email}`, 10, 60 * 60))) return pending(placeholderId, false)
        const sent = await sendVerificationCode(existing, req.cookies?.wabek_lang || body.language || existing.language, {
          id: placeholderId, signup: { password_hash: typedHash, name: body.name, phone: body.phone || null },
        })
        return pending(placeholderId, sent.sent)
      }
      // Already registered: reveal
      // nothing. The owner of the address gets a reset link by email; the
      // caller gets the same answer as a new sign-up, with an id that matches
      // no account (no code will ever arrive for it). Like a real pending
      // sign-up, the same email + password always get the same id, and the
      // send limit / "codeSent" behave as if a code had been sent.
      if (existing.is_active !== false && await hitRateLimit(`forgot:${email}`, 3, 60 * 60)) {
        try { await sendPasswordResetLink(existing) } catch (e) { console.error('[register] reset link failed:', e) }
      }
      return pending(placeholderId, await simulatePendingOtpSend(placeholderId, 'registration'))
    }

    const passwordHash = await hashPassword(body.password)

    const created = await createUserAccount({
      email,
      name: body.name,
      phone: body.phone || null,
      passwordHash,
      // Usable only after the emailed code is entered.
      isVerified: false,
      referredBy: invite?.reseller_id || null,
      language: pickLang(body.language || req.cookies?.wabek_lang, req.headers['accept-language']),
      timezone: knownTimeZone(body.timezone),
    })
    if (!created.ok) return res.status(500).json({ error: 'Registration failed' })
    const user = created.user

    if (invite) invited = await applyInvite(db, invite, user.id)

    await logAction({ userId: user.id, action: 'register', ipAddress: getClientIp(req) })
    await onSignup(req, { id: user.id, email: user.email, referred_by: (invited && invite?.reseller_id) || null }) // platform growth: affiliate + trial

    const sent = await sendVerificationCode(user, user.language)
    return pending(user.id, sent.sent)
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({ error: 'Invalid data', details: err.errors.map(e => ({ path: e.path, message: e.message })) })
    }
    console.error('[register] error:', err)
    return res.status(500).json({ error: 'Registration failed' })
  }
}
