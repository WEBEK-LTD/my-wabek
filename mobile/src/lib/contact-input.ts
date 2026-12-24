// The add-contact fields, checked like the server checks them: the e-mail rule of
// lib/contact-input.ts and the number rule of lib/integrations/util.ts in the web app
// (tests/contacts keeps the copies equal).

const EMAIL_RE = /^(?!\.)(?!.*\.\.)([A-Z0-9_'+\-.]*)[A-Z0-9_+-]@([A-Z0-9][A-Z0-9-]*\.)+[A-Z]{2,}$/i
export const isEmail = (v: string): boolean => v.length <= 254 && EMAIL_RE.test(v)

/** Keyboards and copied text add spaces, a dot or a comma at the end and invisible direction marks. */
export function cleanEmail(v: string): string {
  return v.replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '').trim().replace(/[\s.,\u060C;]+$/, '')
}

/** The digits of a full number, country code first; '' when it cannot be one. */
export function fullPhone(typed: string): string {
  const text = typed
    .replace(/[\u0660-\u0669]/g, c => String(c.charCodeAt(0) - 0x660))
    .replace(/[\u06F0-\u06F9]/g, c => String(c.charCodeAt(0) - 0x6f0))
  const intl = /^\D*(\+|00)/.test(text)
  const digits = (intl ? text.replace('(0)', '') : text).replace(/\D/g, '').replace(/^00/, '')
  return /^[1-9]\d{7,14}$/.test(digits) ? digits : ''
}
