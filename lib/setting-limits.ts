// The settings of Admin → Settings that have limits: one table for the form, for
// what the API accepts and for the code that reads the value. No imports: the page uses it too.
export interface NumberLimit { min: number; max: number; def: number }

export const NUMBER_SETTINGS = {
  otp_expiry_minutes: { min: 1, max: 60, def: 10 },
  otp_max_attempts: { min: 3, max: 10, def: 5 },
  max_login_attempts: { min: 3, max: 20, def: 5 },
  lockout_minutes: { min: 5, max: 1440, def: 15 },
} as const satisfies Record<string, NumberLimit>
export type NumberSetting = keyof typeof NUMBER_SETTINGS

const BOOLEAN_SETTINGS = ['maintenance_mode', 'allow_registration', 'require_strong_password', 'web_checkout_enabled', 'android_billing_live', 'impersonation_notify_user']
/** A Meta template name; empty = the built-in one. */
const TEMPLATE_NAME = /^[a-z0-9_]{0,512}$/

export const isNumberSetting = (key: string): key is NumberSetting => Object.prototype.hasOwnProperty.call(NUMBER_SETTINGS, key)

function whole(value: unknown): number | null {
  const text = typeof value === 'number' || typeof value === 'string' ? String(value).trim() : ''
  return /^\d{1,9}$/.test(text) ? Number(text) : null
}

/** Why this value cannot be saved under this key; null when it can (or the key has no rule). */
export function settingProblem(key: string, value: unknown): 'number' | 'boolean' | 'template_name' | null {
  if (isNumberSetting(key)) {
    const n = whole(value)
    return n !== null && n >= NUMBER_SETTINGS[key].min && n <= NUMBER_SETTINGS[key].max ? null : 'number'
  }
  if (BOOLEAN_SETTINGS.includes(key)) return [true, false, 'true', 'false'].includes(value as boolean) ? null : 'boolean'
  if (key === 'otp_template_name') return typeof value === 'string' && TEMPLATE_NAME.test(value.trim()) ? null : 'template_name'
  return null
}

/** The number the system works with: the default without a usable value, never outside the limits. */
export function limitedNumber(key: NumberSetting, value: unknown): number {
  const { min, max, def } = NUMBER_SETTINGS[key]
  const n = whole(value)
  return n === null ? def : Math.min(max, Math.max(min, n))
}
