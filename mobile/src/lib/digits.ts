// Digits as people type them and phone values as the server stores them (no React:
// tests/mobile-inbox/digits.test.ts). A contact met on Instagram, Messenger, Telegram
// or by email has a stand-in instead of a number ("x-ig-…", lib/channels/types.ts of the
// server) and WhatsApp may hide a number ("…@lid"): neither can be shown or called.

/** Arabic and Persian digits → 0-9, the Arabic decimal mark → a dot, the thousands mark → a comma. */
export const latinDigits = (v: string | null | undefined): string =>
  String(v ?? '').replace(/[\u0660-\u0669\u06F0-\u06F9]/g, d => String(d.charCodeAt(0) & 15)).replace(/\u066B/g, '.').replace(/\u066C/g, ',')

const CHANNEL_OF: Record<string, 'instagram' | 'messenger' | 'telegram' | 'sms' | 'email'> = { ig: 'instagram', fb: 'messenger', tg: 'telegram', sms: 'sms', em: 'email' }

export type PhoneKind =
  | { kind: 'number'; text: string }
  | { kind: 'channel'; channel: 'instagram' | 'messenger' | 'telegram' | 'sms' | 'email' }
  | { kind: 'hidden' }
  | { kind: 'none' }

/** What a stored phone value is, and how to write it ("+966501234567"). */
export function phoneKind(p: string | null | undefined): PhoneKind {
  const s = String(p ?? '').trim()
  if (!s || s === 'pending' || s.startsWith('anon-')) return { kind: 'none' }
  const channel = CHANNEL_OF[/^x-([a-z]{2,3})-/.exec(s)?.[1] || '']
  if (channel) return { kind: 'channel', channel }
  if (/^x-[a-z]{2,3}-/.test(s)) return { kind: 'none' }
  if (s.endsWith('@lid')) return { kind: 'hidden' }
  return { kind: 'number', text: /^\d{6,}$/.test(s) ? `+${s}` : s }
}

/** Digits to call, open in WhatsApp or put into a form; '' when there is no number behind the value. */
export function dialDigits(p: string | null | undefined): string {
  const k = phoneKind(p)
  if (k.kind !== 'number' || k.text.includes('@')) return ''
  const d = latinDigits(k.text).replace(/\D/g, '')
  return d.length >= 6 ? d : ''
}
