import type { MessageKey as AuthCopyKey } from '@/locales/auth'

/** Only same-site relative paths (no protocol-relative //evil.com or /\evil.com). */
export function safeRedirect(v: unknown, fallback = '/dashboard'): string {
  return typeof v === 'string' && /^\/(?![\/\\])[^\\\s]*$/.test(v) ? v : fallback
}

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function validateEmail(email: string): AuthCopyKey | null {
  if (!email.trim()) return 'err_email_required'
  if (!EMAIL_RE.test(email.trim())) return 'err_email_invalid'
  return null
}

export type AuthErrorView = { title?: AuthCopyKey; body: AuthCopyKey; vars?: Record<string, string | number>; tone: 'danger' | 'warning'; raw?: string }

/** Turn a server auth error into localized copy (unknown server messages are kept in `raw` and shown only in the English UI). */
export function describeAuthError(err: any): AuthErrorView {
  if (!err?.response) return { body: 'err_network', tone: 'danger' }
  const status: number = err.response.status
  const msg: string = String(err.response.data?.error || err.response.data?.details || '')
  if (err.response.data?.code === 'otp_resend_expired') return { body: 'err_otp_resend_expired', tone: 'warning' }
  // Account governance (IP allow-list, SSO required).
  if (err.response.data?.code === 'ip_not_allowed') return { body: 'err_ip_blocked', tone: 'warning' }
  if (err.response.data?.code === 'sso_required') return { body: 'err_sso_required', tone: 'warning' }
  if (err.response.data?.code === 'team_access_revoked') return QUERY_ERRORS.team_access_revoked
  if (/suspended/i.test(msg)) return { title: 'err_suspended_t', body: 'err_suspended_d', tone: 'danger' }
  const locked = msg.match(/locked\. Try again in (\d+)/i)
  if (locked) return { title: 'err_locked_t', body: 'err_locked_d', vars: { mins: Number(locked[1]) }, tone: 'warning' }
  if (err.response.data?.code === 'maintenance') return QUERY_ERRORS.maintenance
  if (/locked/i.test(msg)) return { title: 'err_locked_t', body: 'err_locked_d_generic', tone: 'warning' }
  // Five wrong codes: that code is dead, but a new one can be requested right away.
  if (err.response.data?.code === 'otp_exhausted' || /request a new code/i.test(msg)) return { body: 'err_otp_exhausted', tone: 'danger' }
  if (status === 429 || /too many/i.test(msg)) return { title: 'err_rate_t', body: 'err_rate_d', tone: 'warning' }
  if (/invalid email or password/i.test(msg)) return { body: 'err_invalid', tone: 'danger' }
  if (/could not send your verification code/i.test(msg)) return { body: 'err_otp_unavailable', tone: 'danger' }
  if (err.response.data?.code === 'otp_invalid' || /invalid or expired verification code/i.test(msg)) return { body: 'err_otp_bad', tone: 'danger' }
  if ((/expired/i.test(msg) && /code/i.test(msg)) || /already used/i.test(msg)) return { body: 'err_otp_expired', tone: 'danger' }
  if (/invalid (verification )?code|incorrect code|wrong code|invalid otp/i.test(msg)) return { body: 'err_otp_invalid', tone: 'danger' }
  if (msg && !/failed$/i.test(msg)) return { body: 'err_generic', tone: 'danger', raw: msg }
  return { body: 'err_generic', tone: 'danger' }
}

const QUERY_ERRORS: Record<string, AuthErrorView> = {
  account_suspended: { title: 'err_suspended_t', body: 'err_suspended_d', tone: 'danger' },
  team_access_revoked: { title: 'err_team_access_t', body: 'err_team_access_d', tone: 'danger' },
  server_error: { body: 'err_generic', tone: 'danger' },
  invalid_link: { body: 'err_magic', tone: 'danger' },
  oauth_unverified: { title: 'err_oauth_unverified_t', body: 'err_oauth_unverified', tone: 'warning' },
  registration_disabled: { body: 'reg_err_disabled', tone: 'warning' },
  maintenance: { body: 'err_maintenance', tone: 'warning' },
  no_code: { body: 'err_oauth_no_code', tone: 'danger' },
  no_token: { body: 'err_oauth_no_code', tone: 'danger' },
  exchange_failed: { body: 'err_oauth_no_code', tone: 'danger' },
  oauth_cancelled: { body: 'err_oauth_cancelled', tone: 'warning' },
  oauth_state: { body: 'err_oauth_state', tone: 'warning' },
  oauth_provider: { body: 'err_oauth_provider', tone: 'danger' },
  otp_rate_limited: { title: 'err_rate_t', body: 'err_rate_d', tone: 'warning' },
  otp_unavailable: { body: 'err_otp_unavailable', tone: 'danger' },
  // Account governance: IP allow-list, single sign-on (lib/governance).
  ip_not_allowed: { body: 'err_ip_blocked', tone: 'warning' },
  sso_required: { body: 'err_sso_required', tone: 'warning' },
  sso_no_member: { body: 'err_sso_no_member', tone: 'danger' },
  sso_domain: { body: 'err_sso_domain', tone: 'danger' },
  sso_unverified: { body: 'err_sso_domain', tone: 'danger' },
  sso_cancelled: { body: 'err_oauth_cancelled', tone: 'warning' },
  sso_state: { body: 'err_oauth_state', tone: 'warning' },
  ip_recovery_invalid: { body: 'err_ip_recovery_invalid', tone: 'warning' },
}

/** Whether the login page has its own message for this code. */
export const knownSignInError = (code: unknown): code is string => typeof code === 'string' && Object.prototype.hasOwnProperty.call(QUERY_ERRORS, code)

/** Messages for `?error=` on the login page (OAuth / magic link failures). */
export function describeQueryError(code: unknown): AuthErrorView | null {
  if (typeof code !== 'string' || !code) return null
  if (QUERY_ERRORS[code]) return QUERY_ERRORS[code]
  if (/suspended/i.test(code)) return { title: 'err_suspended_t', body: 'err_suspended_d', tone: 'danger' }
  if (/^sso_/.test(code)) return { body: 'err_sso_failed', tone: 'danger' }
  return { body: 'err_oauth', tone: 'danger' }
}
