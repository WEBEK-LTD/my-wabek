// Pure UI helpers for contacts whose `phone` may be a channel placeholder
// (`x-ig-…`, `x-fb-…`, `x-tg-…`, `x-em-…`). A placeholder is never shown as a
// number and never offered for WhatsApp / call actions.
import { displayPhone, isPlaceholderPhone } from './types'

/** True when the value is a real phone number WhatsApp (wa.me, send, call) can use. */
export function canUseWhatsApp(phone: unknown): boolean {
  if (typeof phone !== 'string' || isPlaceholderPhone(phone) || phone.includes('@')) return false
  return /^\+?\d[\d\s-]{4,}$/.test(phone.trim())
}

/** "+966…" for display, or '' for a placeholder / empty value. */
export const phoneText = (phone: unknown): string => displayPhone(phone) || ''

/** A contact's name, else its displayable phone, else `fallback`. */
export const contactLabel = (c: { name?: string | null; phone?: string | null } | null | undefined, fallback = ''): string =>
  (c && (c.name || displayPhone(c.phone))) || fallback
