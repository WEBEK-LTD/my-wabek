// Contracts — pure rules shared by the dashboard API, the public signing API
// and tests (no database, no Node-only modules).
import { toLatinDigits } from '@/lib/bot-text'

export const CONTRACT_STATUSES = ['draft', 'sent', 'viewed', 'signed', 'declined', 'expired', 'void'] as const
export type ContractStatus = (typeof CONTRACT_STATUSES)[number]

export const CONTRACT_LANGUAGES = ['en', 'ar', 'fr', 'tr'] as const
export type ContractLanguage = (typeof CONTRACT_LANGUAGES)[number]

export const OTP_TTL_MS = 10 * 60_000
export const OTP_MAX_ATTEMPTS = 5
/** How long a verified code allows signing. */
export const OTP_SIGN_WINDOW_MS = 30 * 60_000
export const DEFAULT_EXPIRY_DAYS = 14

export const isLanguage = (v: unknown): v is ContractLanguage => typeof v === 'string' && (CONTRACT_LANGUAGES as readonly string[]).includes(v)

/** Digits only, 8–15 long (E.164 without "+"), else null: also without a country code ("0501234567") and for a hidden WhatsApp number ("…@lid"). */
export function normalizePhone(v: unknown): string | null {
  if ((typeof v !== 'string' && typeof v !== 'number') || String(v).includes('@')) return null
  const d = toLatinDigits(String(v)).replace(/[^\d]/g, '').replace(/^00/, '')
  return d.length >= 8 && d.length <= 15 && !d.startsWith('0') ? d : null
}

/** {{date}}: today in the account's time zone, written in the contract's language. */
export function contractDate(language: ContractLanguage, timeZone?: string | null, now: Date = new Date()): string {
  const locale = language === 'ar' ? 'ar-u-nu-latn' : language === 'en' ? 'en-GB' : language
  const format = { year: 'numeric', month: 'long', day: 'numeric' } as const
  try { return new Intl.DateTimeFormat(locale, { ...format, timeZone: timeZone || 'UTC' }).format(now) } catch { return new Intl.DateTimeFormat(locale, { ...format, timeZone: 'UTC' }).format(now) }
}

/** "+9665•••••567" — enough to recognise a number, not to reuse it. */
export function maskPhone(phone: string | null | undefined): string {
  const d = String(phone || '').replace(/[^\d]/g, '')
  if (d.length <= 6) return '•'.repeat(d.length)
  return `+${d.slice(0, 4)}${'•'.repeat(d.length - 7)}${d.slice(-3)}`
}

/** Statuses in which the signer can still act. */
export const isOpenForSigning = (s: string) => s === 'sent' || s === 'viewed'

/** Effective status (a sent link past its expiry reads as expired). */
export function effectiveStatus(c: { status: string; expires_at?: string | null }, now: Date = new Date()): ContractStatus {
  if (isOpenForSigning(c.status) && c.expires_at && Date.parse(c.expires_at) <= now.getTime()) return 'expired'
  return c.status as ContractStatus
}

export type OtpCheck = 'ok' | 'no_code' | 'expired' | 'too_many' | 'wrong'

/** Check a submitted code against the stored state (hash comparison is done by the caller's `matches`). */
export function checkOtp(c: { otp_hash?: string | null; otp_expires_at?: string | null; otp_attempts?: number | null }, matches: boolean, now: Date = new Date()): OtpCheck {
  if (!c.otp_hash) return 'no_code'
  if ((c.otp_attempts || 0) >= OTP_MAX_ATTEMPTS) return 'too_many'
  if (!c.otp_expires_at || Date.parse(c.otp_expires_at) <= now.getTime()) return 'expired'
  return matches ? 'ok' : 'wrong'
}

/** Whether a verified code still allows signing now. */
export const otpStillValid = (verifiedAt: string | null | undefined, now: Date = new Date()) =>
  !!verifiedAt && now.getTime() - Date.parse(verifiedAt) <= OTP_SIGN_WINDOW_MS

/** A drawn signature: a PNG data URL of reasonable size. Returns the bytes or null. */
export function parseSignaturePng(dataUrl: unknown): Uint8Array | null {
  if (typeof dataUrl !== 'string') return null
  const m = dataUrl.match(/^data:image\/png;base64,([A-Za-z0-9+/=]+)$/)
  if (!m || m[1].length > 700_000) return null
  const bytes = Uint8Array.from(Buffer.from(m[1], 'base64'))
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  if (bytes.length < 60 || !sig.every((b, i) => bytes[i] === b)) return null
  return bytes
}

/** Default WhatsApp texts (the account can edit the message before sending). */
export const SEND_TEXT: Record<ContractLanguage, (p: { business: string; title: string; link: string; days: number }) => string> = {
  en: p => `${p.business} sent you "${p.title}" to review and sign.\n\nOpen the link to read it and sign from your phone (valid for ${p.days} days):\n${p.link}`,
  ar: p => `أرسل لك ${p.business} المستند "${p.title}" لمراجعته وتوقيعه.\n\nافتح الرابط لقراءته وتوقيعه من هاتفك (صالح لمدة ${p.days} يومًا):\n${p.link}`,
  fr: p => `${p.business} vous a envoyé « ${p.title} » à relire et signer.\n\nOuvrez le lien pour le lire et le signer depuis votre téléphone (valable ${p.days} jours) :\n${p.link}`,
  tr: p => `${p.business} size incelemeniz ve imzalamanız için "${p.title}" belgesini gönderdi.\n\nOkumak ve telefonunuzdan imzalamak için bağlantıyı açın (${p.days} gün geçerli):\n${p.link}`,
}

export const OTP_TEXT: Record<ContractLanguage, (p: { business: string; code: string }) => string> = {
  en: p => `${p.business}: your signing code is *${p.code}*. It expires in 10 minutes. Do not share it.`,
  ar: p => `${p.business}: رمز التوقيع الخاص بك هو *${p.code}*. ينتهي خلال 10 دقائق. لا تشاركه مع أحد.`,
  fr: p => `${p.business} : votre code de signature est *${p.code}*. Il expire dans 10 minutes. Ne le partagez pas.`,
  tr: p => `${p.business}: imza kodunuz *${p.code}*. 10 dakika içinde geçerliliğini yitirir. Kimseyle paylaşmayın.`,
}

export const SIGNED_TEXT: Record<ContractLanguage, (p: { business: string; title: string }) => string> = {
  en: p => `Thank you — you signed "${p.title}". ${p.business} has received your signed copy.`,
  ar: p => `شكرًا لك — تم توقيع "${p.title}". استلم ${p.business} نسختك الموقّعة.`,
  fr: p => `Merci — vous avez signé « ${p.title} ». ${p.business} a reçu votre exemplaire signé.`,
  tr: p => `Teşekkürler — "${p.title}" belgesini imzaladınız. ${p.business} imzalı kopyanızı aldı.`,
}
