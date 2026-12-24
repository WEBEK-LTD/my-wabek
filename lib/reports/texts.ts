// Weekly report / morning brief texts and formatting (server side).
import { symbolOrder } from '@/lib/symbol-order'
import { translate } from '@/lib/i18n-local'
import dict from '@/locales/dashboard/reports/messages'
import type { Suggestion } from './core/brief'

export type Lang = 'en' | 'ar' | 'fr' | 'tr'
export const LANGS: Lang[] = ['en', 'ar', 'fr', 'tr']
export const asLang = (v: unknown): Lang => ((LANGS as string[]).includes(String(v)) ? (v as Lang) : 'en')
type Key = keyof typeof dict.en

export const tr = (lang: Lang, key: Key, vars?: Record<string, string | number>) => translate(dict, lang, key, vars)

const INTL: Record<Lang, string> = { en: 'en-GB', ar: 'ar-u-nu-latn', fr: 'fr-FR', tr: 'tr-TR' }

export function fmtMoney(amount: number, currency: string, lang: Lang): string {
  try { return symbolOrder(new Intl.NumberFormat(INTL[lang], { style: 'currency', currency, maximumFractionDigits: 0 }).format(amount)) } catch { return `${Math.round(amount)} ${currency}` }
}
export function fmtNum(n: number, lang: Lang): string {
  try { return new Intl.NumberFormat(INTL[lang]).format(n) } catch { return String(n) }
}
/** "7–13 Dec 2026" */
export function fmtPeriod(from: string, to: string, lang: Lang): string {
  try {
    const f = new Intl.DateTimeFormat(INTL[lang], { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
    const a = new Date(`${from}T12:00:00Z`), b = new Date(`${to}T12:00:00Z`)
    // formatRange exists on Node 18+.
    return (f as Intl.DateTimeFormat & { formatRange: (x: Date, y: Date) => string }).formatRange(a, b)
  } catch { return `${from} – ${to}` }
}
export function fmtMinutes(min: number | null, lang: Lang): string {
  if (min === null || min === undefined) return tr(lang, 'none')
  return min >= 120 ? tr(lang, 'hours', { n: fmtNum(Math.round(min / 6) / 10, lang) }) : tr(lang, 'minutes', { n: fmtNum(Math.round(min), lang) })
}

export function suggestionText(s: Suggestion, lang: Lang): string {
  return tr(lang, `s_${s.code}` as Key, s.params)
}
