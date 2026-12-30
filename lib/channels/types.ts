// Channels of the unified inbox — shared by server and dashboard (imports nothing but plain texts).
import hiddenNumber from '@/locales/dashboard/channels/hidden-number'

export const CHANNELS = ['whatsapp', 'instagram', 'messenger', 'telegram', 'sms', 'email'] as const
export type Channel = (typeof CHANNELS)[number]
/** Channels connected through lib/channels (WhatsApp stays on whatsapp_instances). */
export const EXTRA_CHANNELS = ['instagram', 'messenger', 'telegram', 'sms', 'email'] as const
export type ExtraChannel = (typeof EXTRA_CHANNELS)[number]
export const SMS_PROVIDERS = ['twilio', 'infobip'] as const
export type SmsProvider = (typeof SMS_PROVIDERS)[number]
export const EMAIL_INBOUND_PROVIDERS = ['mailgun', 'sendgrid', 'postmark'] as const
export type EmailInboundProvider = (typeof EMAIL_INBOUND_PROVIDERS)[number]

export const isChannel = (v: unknown): v is Channel => typeof v === 'string' && (CHANNELS as readonly string[]).includes(v)
export const isExtraChannel = (v: unknown): v is ExtraChannel => typeof v === 'string' && (EXTRA_CHANNELS as readonly string[]).includes(v)

export const PROVIDER_OF: Record<ExtraChannel, readonly string[]> = {
  instagram: ['meta'], messenger: ['meta'], telegram: ['telegram'], sms: SMS_PROVIDERS, email: ['email'],
}

/**
 * Composer limits per channel (size of one message as ./rules textSize counts it, attachments).
 *   instagram: 1000 bytes of UTF-8 (Instagram Messaging text limit)
 *   messenger: 2000 (Send API text limit)
 *   telegram:  4096 (sendMessage text), captions 1024
 *   sms:       1600 (Twilio's concatenated maximum)
 *   email:     50 000 (practical cap for an inbox reply)
 */
export const CHANNEL_LIMITS: Record<Channel, { maxText: number; attachments: boolean; maxBytes: number; window: 'meta_24h' | 'wa_24h' | 'none' }> = {
  whatsapp: { maxText: 4096, attachments: true, maxBytes: 16 * 1024 * 1024, window: 'wa_24h' },
  instagram: { maxText: 1000, attachments: true, maxBytes: 8 * 1024 * 1024, window: 'meta_24h' },
  messenger: { maxText: 2000, attachments: true, maxBytes: 25 * 1024 * 1024, window: 'meta_24h' },
  telegram: { maxText: 4096, attachments: true, maxBytes: 20 * 1024 * 1024, window: 'none' },
  sms: { maxText: 1600, attachments: false, maxBytes: 0, window: 'none' },
  email: { maxText: 50000, attachments: true, maxBytes: 10 * 1024 * 1024, window: 'none' },
}

// ── Contacts without a phone number ──────────────────────────────────────────
// contacts.phone is NOT NULL and UNIQUE per account. A contact first met on
// Instagram / Messenger / Telegram / email gets a placeholder "phone" made of
// LETTERS ONLY ("x-ig-bcdefg…"): every WhatsApp send strips non-digits, so a
// placeholder can never reach a real number, and the duplicate finder's phone
// key (last 9 digits) ignores it.
const PREFIX: Record<ExtraChannel, string> = { instagram: 'ig', messenger: 'fb', telegram: 'tg', sms: 'sms', email: 'em' }
const LETTERS = 'abcdefghij'

export function placeholderPhone(channel: ExtraChannel, accountRef: string, externalId: string): string {
  // Digits → letters; anything else → letters from a tiny hash, keeping it stable.
  const src = `${accountRef}:${externalId}`
  let h = 0
  for (let i = 0; i < src.length; i++) h = (h * 31 + src.charCodeAt(i)) >>> 0
  const body = String(externalId).replace(/\D/g, '').slice(-14).split('').map(d => LETTERS[Number(d)]).join('')
  const salt = h.toString().split('').map(d => LETTERS[Number(d)]).join('').slice(0, 8)
  return `x-${PREFIX[channel]}-${body || 'z'}-${salt}`
}

/** The channel of a placeholder made by placeholderPhone(); null for a phone number. */
export const channelOfPlaceholder = (phone: unknown): ExtraChannel | null => {
  const m = typeof phone === 'string' ? /^x-([a-z]{2,3})-/.exec(phone) : null
  return m ? (Object.keys(PREFIX) as ExtraChannel[]).find(c => PREFIX[c] === m[1]) || null : null
}

/** Also true for `anon-…`, the phone of an anonymised contact (lib/governance/privacy-logic.ts). */
export const isPlaceholderPhone = (phone: unknown): boolean => typeof phone === 'string' && /^(x-[a-z]{2,3}|anon)-/.test(phone)

/** WhatsApp hides this customer's number: `phone` holds WhatsApp's own id ("…@lid"), which can only be answered. */
export const isHiddenNumber = (phone: unknown): boolean => typeof phone === 'string' && phone.endsWith('@lid')

/**
 * Meta's id of a customer with a WhatsApp username, whose number it does not
 * tell ("TR.1234…": the country, then an id only this business knows). Stored
 * as a hidden number ("TR.1234…@lid"). Null for a number and for the hidden
 * ids of QR numbers (digits only), which Meta does not know.
 */
export const waUserId = (phone: unknown): string | null => (typeof phone === 'string' && /^([A-Z]{2}\.[A-Za-z0-9.]{1,140})@lid$/.exec(phone)?.[1]) || null
export const hiddenPhone = (userId: string): string => `${userId}@lid`

/** Where WhatsApp delivers: the digits of a number, the id of a hidden number as it is (its digits are nobody's number). */
export const waAddress = (phone: unknown): string => (isHiddenNumber(phone) ? String(phone) : String(phone || '').replace(/\D/g, ''))

/** Phone to show in the UI ("+966…"), "Hidden number" in the language of the page, or null for a placeholder. */
export function displayPhone(phone: unknown): string | null {
  if (typeof phone !== 'string' || !phone || isPlaceholderPhone(phone)) return null
  if (isHiddenNumber(phone)) return (typeof document !== 'undefined' && hiddenNumber[document.documentElement.lang]) || hiddenNumber.en
  return phone.startsWith('+') || phone.includes('@') ? phone : `+${phone}`
}
