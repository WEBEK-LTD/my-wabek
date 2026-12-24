// What a new password must look like, wherever one is set: sign-up, reset, team
// invitation, sub-account, settings. Signing in with an older password is never refused.
import { getSetting } from './settings'

export const PASSWORD_MIN = 8
const PASSWORD_MAX = 256
const COMMON = /^(password|passw0rd|qwerty|abc|welcome|admin|letmein|iloveyou|wabek)?[\d!@#$.*_-]*$/i

export type PasswordProblem = { error: string; code: 'password_too_short' | 'password_too_long' | 'password_weak' }

/** `strong`: also a letter and a number, and none of the passwords everybody tries first. */
export function passwordProblem(password: string, strong: boolean): PasswordProblem | null {
  if (password.length < PASSWORD_MIN) return { error: `Password must be at least ${PASSWORD_MIN} characters`, code: 'password_too_short' }
  if (password.length > PASSWORD_MAX) return { error: 'Password is too long', code: 'password_too_long' }
  if (strong && (!/\p{L}/u.test(password) || !/\p{N}/u.test(password) || COMMON.test(password))) {
    return { error: 'Choose a stronger password: use letters and numbers, and avoid common passwords like Password123.', code: 'password_weak' }
  }
  return null
}

/** The rule of Admin → Settings → Security ("Require strong passwords"). */
export async function newPasswordProblem(password: string): Promise<PasswordProblem | null> {
  const on = await getSetting('require_strong_password', false)
  return passwordProblem(password, on === true || on === 'true')
}
