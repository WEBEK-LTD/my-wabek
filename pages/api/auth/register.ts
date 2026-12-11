import { NextApiRequest, NextApiResponse } from 'next'
import { z } from 'zod'
import { supabaseAdmin } from '@/lib/supabase'
import { comparePassword, createUserAccount, hashPassword } from '@/lib/auth'
import { authRateLimitAsync, hitRateLimit, logAction, getClientIp } from '@/lib/middleware'
import { getSetting } from '@/lib/settings'
import { maskEmail, placeholderUserId, sendPasswordResetLink, sendVerificationCode } from '@/lib/auth-flows'
import { simulatePendingOtpSend } from '@/lib/otp'
import { v4 as uuidv4 } from 'uuid'
import { onSignup } from '@/lib/platform-growth/hooks'

const MAX_INVITE_TRIAL_DAYS = 30

const schema = z.object({
  email: z.string().email().max(254),
  password: z.string().min(8).max(256),
  name: z.string().trim().min(2).max(100),
  phone: z.string().trim().regex(/^\+?[0-9 ()-]{6,24}$/).optional().or(z.literal('')),
  invite_code: z.string().trim().max(64).optional(),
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
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (!(await authRateLimitAsync(req, res))) return
  if (!(await hitRateLimit(`register:${getClientIp(req)}`, 10, 60 * 60))) {
    return res.status(429).json({ error: 'Too many registrations from this network. Please try again later.' })
  }

  try {
    const body = schema.parse(req.body)
    const email = body.email.toLowerCase().trim()
    const db = supabaseAdmin()

    // Check if registration is allowed
    const allowReg = await getSetting('allow_registration', 'true')
    if (allowReg === 'false' || allowReg === false) {
      return res.status(403).json({ error: 'Registration is currently disabled' })
    }

    const pending = (userId: string, codeSent: boolean) => res.status(201).json({
      success: true,
      requiresVerification: true,
      userId,
      method: 'email',
      email: maskEmail(email),
      codeSent,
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
      // Already registered (or someone else's unverified sign-up): reveal
      // nothing. The owner of the address gets a reset link by email; the
      // caller gets the same answer as a new sign-up, with an id that matches
      // no account (no code will ever arrive for it). Like a real pending
      // sign-up, the same email + password always get the same id, and the
      // send limit / "codeSent" behave as if a code had been sent.
      await hashPassword(body.password) // same cost as a real sign-up
      if (existing.is_active !== false && await hitRateLimit(`forgot:${email}`, 3, 60 * 60)) {
        try { await sendPasswordResetLink(existing) } catch (e) { console.error('[register] reset link failed:', e) }
      }
      const placeholderId = placeholderUserId(email, body.password)
      return pending(placeholderId, await simulatePendingOtpSend(placeholderId, 'registration'))
    }

    const passwordHash = await hashPassword(body.password)

    // Handle reseller invite code
    let inviteRecord: any = null
    if (body.invite_code) {
      const { data: invite } = await db.from('reseller_invites')
        .select('*, reseller_plan:reseller_plan_id(id, reseller_id, base_plan_id, is_active)')
        .eq('code', body.invite_code.toUpperCase().trim())
        .eq('is_active', true)
        .maybeSingle()

      if (invite && (!invite.expires_at || new Date(invite.expires_at) > new Date())) {
        if (!invite.max_uses || invite.use_count < invite.max_uses) {
          // Only approved resellers can refer users / grant trials.
          const { data: rp } = await db.from('reseller_profiles')
            .select('is_approved').eq('user_id', invite.reseller_id).maybeSingle()
          if (rp?.is_approved) inviteRecord = invite
        }
      }
    }

    const created = await createUserAccount({
      email,
      name: body.name,
      phone: body.phone || null,
      passwordHash,
      // Usable only after the emailed code is entered.
      isVerified: false,
      referredBy: inviteRecord?.reseller_id || null,
    })
    if (!created.ok) return res.status(500).json({ error: 'Registration failed' })
    const user = created.user

    // Activate reseller invite
    if (inviteRecord) {
      await db.from('reseller_invites').update({
        use_count: (inviteRecord.use_count || 0) + 1,
      }).eq('id', inviteRecord.id)

      await db.from('reseller_referrals').insert({
        id: uuidv4(),
        reseller_id: inviteRecord.reseller_id,
        referred_user_id: user.id,
        invite_code: inviteRecord.code,
        total_earned: 0,
      }).select().maybeSingle()

      // If invite has a plan, activate it with a (capped) trial — but only if
      // the reseller plan really belongs to this reseller and both it and the
      // base plan are active.
      const rplan = inviteRecord.reseller_plan
      const trialDays = Math.min(Math.max(parseInt(String(inviteRecord.trial_days || 0), 10) || 0, 0), MAX_INVITE_TRIAL_DAYS)
      if (rplan?.base_plan_id && rplan.reseller_id === inviteRecord.reseller_id && rplan.is_active !== false && trialDays > 0) {
        const { data: basePlan } = await db.from('plans').select('id, is_active').eq('id', rplan.base_plan_id).maybeSingle()
        if (basePlan && basePlan.is_active !== false) {
          const planExpiry = new Date(Date.now() + trialDays * 24 * 60 * 60 * 1000)
          await db.from('users').update({
            plan_id: basePlan.id,
            plan_expires_at: planExpiry.toISOString(),
          }).eq('id', user.id)
        }
      }
    }

    await logAction({ userId: user.id, action: 'register', ipAddress: getClientIp(req) })
    await onSignup(req, { id: user.id, email: user.email, referred_by: inviteRecord?.reseller_id || null }) // platform growth: affiliate + trial

    // A brand-new account still has the default language; the UI language
    // the visitor registered in (wabek_lang cookie) is the better signal.
    const sent = await sendVerificationCode(user, req.cookies?.wabek_lang || user.language)
    return pending(user.id, sent.sent)
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({ error: 'Invalid data', details: err.errors.map(e => ({ path: e.path, message: e.message })) })
    }
    console.error('[register] error:', err)
    return res.status(500).json({ error: 'Registration failed' })
  }
}
