// Customer-facing texts (pure): spoken bot lines, follow-up WhatsApp, video captions.
import { CUSTOMER_TEXT, type CustomerTextKey } from '../../locales/dashboard/voice-video/customer-text'

export type Lang = 'en' | 'ar' | 'fr' | 'tr'
export const LANGS: Lang[] = ['en', 'ar', 'fr', 'tr']
export const asLang = (v: unknown): Lang => (LANGS.includes(String(v).slice(0, 2) as Lang) ? (String(v).slice(0, 2) as Lang) : 'en')

export function ctext(lang: Lang, key: CustomerTextKey, vars: Record<string, string | number | null | undefined> = {}): string {
  const s = (CUSTOMER_TEXT[lang] || CUSTOMER_TEXT.en)[key] ?? CUSTOMER_TEXT.en[key]
  return s.replace(/\{(\w+)\}/g, (_m, k) => (vars[k] === undefined || vars[k] === null ? '' : String(vars[k])))
}

/** "3:07" (m:ss) — durations in CRM notes. */
export function fmtDuration(seconds: number | null | undefined): string {
  const s = Math.max(0, Math.round(Number(seconds) || 0))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}
