// Sign-in checks of the governance settings (#101), run by every sign-in
// method before a session is issued (lib/auth-flows.ts requireSecondFactor,
// SSO callback). All no-ops unless the account owner turned them on.
import type { NextApiRequest } from 'next'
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
 *   403 ip_not_allowed — outside the account's IP allow-list
 *   403 sso_required   — a team member of an account that requires SSO
 *                        (password / Google / magic link refused; owners can
 *                        always sign in without SSO so nobody is locked out)
 */
export async function signInGuard(req: NextApiRequest, user: GuardUser, method: 'password' | 'sso' = 'password'): Promise<GuardResponse | null> {
  const ownerId = user.sub_account_of || user.id
  const isOwner = !user.sub_account_of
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
