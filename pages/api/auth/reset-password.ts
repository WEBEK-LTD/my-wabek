import { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { hashPassword, bumpTokenVersion } from '@/lib/auth'
import { authRateLimitAsync } from '@/lib/middleware'
import { passwordTokenExpired, passwordTokenPurpose } from '@/lib/auth-flows'
import crypto from 'crypto'
import { newPasswordProblem } from '@/lib/password-rule'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (!(await authRateLimitAsync(req, res))) return

  const { token, password } = req.body || {}
  if (typeof token !== 'string' || typeof password !== 'string' || !token || !password) {
    return res.status(400).json({ error: 'Token and password required' })
  }
  // Before the link is used up: it still works for a better password.
  const problem = await newPasswordProblem(password)
  if (problem) return res.status(400).json(problem)

  try {
    const db = supabaseAdmin()
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex')

    // Consume atomically: only the request that deletes the row may proceed.
    const { data: consumed } = await db
      .from('system_logs')
      .delete()
      .eq('action', 'password_reset_token')
      .eq('resource_id', tokenHash)
      .select('id, user_id, details, created_at')

    const log = consumed?.[0]
    if (!log) return res.status(400).json({ error: 'Invalid or expired reset link', code: 'invalid_link' })

    // Reset links live 1 hour, account invitations (sub-accounts) 7 days.
    const purpose = passwordTokenPurpose(log.details)
    if (passwordTokenExpired(log.details, log.created_at)) {
      return res.status(400).json({ error: 'Reset link has expired. Please request a new one.', code: 'link_expired', purpose })
    }

    const passwordHash = await hashPassword(password)
    const { data: target } = await db.from('users').select('id, is_verified').eq('id', log.user_id).maybeSingle()
    const update: Record<string, unknown> = {
      password_hash: passwordHash,
      failed_login_attempts: 0,
      locked_until: null,
      updated_at: new Date().toISOString(),
    }
    // The link was emailed to the account's address, so using it proves the
    // person owns that address. An account that was never verified becomes
    // verified; the phone typed at sign-up (never verified, possibly someone
    // else's) is removed — it can be added again from Settings with a code.
    if (target && target.is_verified === false) {
      update.is_verified = true
      update.phone = null
    }
    const { error } = await db.from('users').update(update).eq('id', log.user_id)
    if (error) {
      console.error('[reset-password] update failed:', error.message)
      return res.status(500).json({ error: 'Could not reset password' })
    }

    // Invalidate every other outstanding reset link and every session.
    await db.from('system_logs').delete().eq('action', 'password_reset_token').eq('user_id', log.user_id)
    await bumpTokenVersion(log.user_id)
    if (update.is_verified) {
      await db.from('otp_pending').update({ is_used: true }).eq('user_id', log.user_id).eq('is_used', false)
    }

    return res.status(200).json({ success: true, purpose })
  } catch (err) {
    console.error('[reset-password] error:', err)
    return res.status(500).json({ error: 'Could not reset password' })
  }
}
