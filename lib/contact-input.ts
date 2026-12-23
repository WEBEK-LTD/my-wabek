// The "add contact" fields (web form, app, API): cleaned and checked the same way everywhere.
// mobile/src/lib/contact-input.ts is the app's copy; tests/contacts keeps the two equal.

/** zod's e-mail rule, so that a form refuses exactly what the server would refuse. */
const EMAIL_RE = /^(?!\.)(?!.*\.\.)([A-Z0-9_'+\-.]*)[A-Z0-9_+-]@([A-Z0-9][A-Z0-9-]*\.)+[A-Z]{2,}$/i
export const isEmail = (v: string): boolean => v.length <= 254 && EMAIL_RE.test(v)

/** Keyboards and copied text add spaces, a dot or a comma at the end and invisible direction marks. */
export function cleanEmail(v: string): string {
  return v.replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '').trim().replace(/[\s.,\u060C;]+$/, '')
}

const FIELD_ERRORS: Record<string, [code: string, error: string]> = {
  phone: ['invalid_phone', 'Enter the phone number with its country code, for example 966501234567.'],
  email: ['invalid_email', 'Enter a valid email address, for example name@example.com.'],
  name: ['invalid_name', 'The name can have up to 200 characters.'],
}

/** 400 body for a refused contact field: the released apps show `error`, newer clients map `code` and `field`. */
export function contactFieldError(issues: Array<{ path: Array<string | number>; message: string }>) {
  const field = String(issues[0]?.path[0] ?? '')
  const [code, error] = FIELD_ERRORS[field] || ['invalid_data', 'Invalid data']
  return { error, code, field, details: issues }
}
