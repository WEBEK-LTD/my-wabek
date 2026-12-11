// SMS opt-out compliance — pure logic (no I/O), shared by lib/channels/server.ts.
// Unit-tested in tests/channels/sms-compliance.test.ts.
//
//   Inbound:  a message that is exactly an opt-out / opt-in keyword (the
//             WhatsApp list of lib/opt-out-keywords plus the carrier-standard
//             SMS keywords) updates the contact and gets ONE confirmation SMS.
//             Twilio's Advanced Opt-Out already answers STOP / START on US and
//             Canadian (+1) numbers, so no confirmation is sent there.
//   Outbound: marketing / automated SMS (journeys) carry a localized
//             "Reply STOP to opt out" line; inbox replies and OTPs do not.
import { matchOptKeyword, normalizeOptText, isArabicText, type OptKeyword } from '../opt-out-keywords'

export type SmsLang = 'en' | 'ar' | 'fr' | 'tr'
export const SMS_LANGS: readonly SmsLang[] = ['en', 'ar', 'fr', 'tr']

/** 'ar-SA' / 'AR' / 'tr_TR' → a supported language, else null. */
export function smsLang(v: unknown): SmsLang | null {
  const l = typeof v === 'string' ? v.trim().toLowerCase().slice(0, 2) : ''
  return (SMS_LANGS as readonly string[]).includes(l) ? (l as SmsLang) : null
}

/** First supported language among the candidates (contact, account default…), else English. */
export function pickSmsLang(...candidates: unknown[]): SmsLang {
  for (const c of candidates) { const l = smsLang(c); if (l) return l }
  return 'en'
}

/** STOP / START keyword of an inbound SMS (whole message), or null. */
export function matchSmsOptKeyword(text: unknown): OptKeyword | null {
  return matchOptKeyword(text, { channel: 'sms' })
}

/** The language a keyword itself is written in (ARRÊT → fr, İPTAL → tr, إلغاء → ar), else null. */
export function keywordLang(text: unknown): SmsLang | null {
  if (typeof text !== 'string') return null
  if (isArabicText(text)) return 'ar'
  const t = normalizeOptText(text)
  if (t === 'arrêt' || t === 'arret') return 'fr'
  if (t === 'iptal') return 'tr'
  return null
}

const CONFIRM: Record<OptKeyword, Record<SmsLang, string>> = {
  opt_out: {
    en: 'You are unsubscribed and will receive no more messages from us. Reply START to subscribe again.',
    ar: 'تم إلغاء اشتراكك ولن تصلك رسائل منا بعد الآن. لإعادة الاشتراك أرسل START.',
    fr: 'Vous êtes désabonné(e) et ne recevrez plus nos messages. Répondez START pour vous réabonner.',
    tr: 'Aboneliğiniz iptal edildi, artık mesajlarımızı almayacaksınız. Tekrar abone olmak için START yazın.',
  },
  opt_in: {
    en: 'You are subscribed again and will receive our messages. Reply STOP to opt out.',
    ar: 'تمت إعادة اشتراكك وستصلك رسائلنا من جديد. للإلغاء أرسل STOP.',
    fr: 'Vous êtes de nouveau abonné(e) à nos messages. Répondez STOP pour vous désabonner.',
    tr: 'Yeniden abone oldunuz, mesajlarımızı alacaksınız. Ayrılmak için STOP yazın.',
  },
}

export function smsOptConfirmation(kind: OptKeyword, lang: SmsLang): string {
  return CONFIRM[kind][lang] || CONFIRM[kind].en
}

/**
 * Whether we send the confirmation ourselves. Twilio Advanced Opt-Out replies
 * to STOP / START on US / Canadian numbers (inbound "To" is +1…), so we stay
 * quiet there to avoid a double reply.
 */
export function shouldSendSmsOptConfirmation(provider: string, toNumber: string): boolean {
  if (provider !== 'twilio') return true
  return !String(toNumber || '').replace(/[^\d+]/g, '').replace(/^\+/, '').startsWith('1')
}

const OPT_OUT_LINE: Record<SmsLang, string> = {
  en: 'Reply STOP to opt out',
  ar: 'للإلغاء أرسل STOP',
  fr: 'Répondez STOP pour vous désabonner',
  tr: 'Ayrılmak için STOP yazın',
}

export const smsOptOutLine = (lang: unknown): string => OPT_OUT_LINE[smsLang(lang) || 'en']

/**
 * Appends the localized opt-out line to a marketing SMS, unless the text
 * already tells how to stop (contains the word STOP, any case).
 */
export function withSmsOptOutLine(text: string, lang?: unknown): string {
  const body = String(text || '').trimEnd()
  if (!body) return body
  if (/(^|[^\p{L}])stop([^\p{L}]|$)/iu.test(body)) return body
  return `${body}\n${smsOptOutLine(lang)}`
}
