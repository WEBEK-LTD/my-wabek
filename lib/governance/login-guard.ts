// Sign-in checks, run by every sign-in method before a session is issued
// (lib/auth-flows.ts requireSecondFactor, SSO callback): the team of a
// suspended account, and the governance settings (#101), which are no-ops
// unless the account owner turned them on.
import type { NextApiRequest } from 'next'
import { ACCOUNT_SUSPENDED_ERROR, TEAM_ACCESS_ENDED_ERROR } from '../auth'
import { isAccountSuspended } from '../account-state'
import { supabaseAdmin } from '../supabase'
import { govSettings } from './settings'
import { ipAllowed } from './ip'
import { IP_BLOCKED_ERROR, requestIp } from './guard'

export interface GuardUser { id: string; sub_account_of?: string | null; otp_mode?: string | null }
export type GuardResponse = { status: number; body: Record<string, unknown> }

export const SSO_REQUIRED_ERROR = {
  error: 'Your team signs in with single sign-on (SSO). Use “Sign in with SSO”.',
  code: 'sso_required',
} as const

/**
 * null → the sign-in may continue. Otherwise the response to send:
 *   403 account_suspended — a team member of a suspended or deleted account
 *                        (the person's own login is checked before this)
 *   403 team_access_revoked — a member whose place in the team is suspended:
 *                        every request would be refused, and the browser would
 *                        only show the empty sign-in form again
 *   403 ip_not_allowed — outside the account's IP allow-list
 *   403 sso_required   — a team member of an account that requires SSO
 *                        (password / Google / magic link refused; owners can
 *                        always sign in without SSO so nobody is locked out)
 */
export async function signInGuard(req: NextApiRequest, user: GuardUser, method: 'password' | 'sso' = 'password'): Promise<GuardResponse | null> {
  const ownerId = user.sub_account_of || user.id
  const isOwner = !user.sub_account_of
  if (!isOwner && await isAccountSuspended(ownerId, { fresh: true })) {
    return { status: 403, body: { ...ACCOUNT_SUSPENDED_ERROR } }
  }
  if (!isOwner) {
    const { data, error } = await supabaseAdmin().from('team_members').select('id')
      .eq('owner_id', ownerId).eq('user_id', user.id).eq('status', 'active').limit(1)
    // A failed read refuses nobody here: every request asks again (lib/auth.ts).
    if (error) console.error('[sign-in] membership lookup failed:', error.message)
    else if (!data?.length) return { status: 403, body: { ...TEAM_ACCESS_ENDED_ERROR } }
  }
  let s
  try { s = await govSettings(ownerId) } catch { return null }
  if (s.ip_allowlist_enabled && !ipAllowed(s, requestIp(req), { isOwner })) {
    return { status: 403, body: { ...IP_BLOCKED_ERROR } }
  }
  if (method !== 'sso' && !isOwner && s.sso_enforced) {
    return { status: 403, body: { ...SSO_REQUIRED_ERROR } }
  }
  return null
}

/**
 * The two-step mode that applies to a sign-in: the person's own choice, or at
 * least "new device" when the account owner enforces 2FA for team members.
 */
export async function effectiveOtpMode(user: GuardUser): Promise<string> {
  const own = user.otp_mode || 'disabled'
  if (own === 'always' || own === 'new_device' || !user.sub_account_of) return own
  try {
    const s = await govSettings(user.sub_account_of)
    return s.enforce_2fa_members ? 'new_device' : own
  } catch {
    return own
  }
}
