// Money and short number formatting in the app's language (Latin digits in Arabic, like the web app).
import { localeOf, useI18n, type Lang } from '@/i18n'

/** Arabic "10 US$": the mark keeps the sign on the right side of its letters (else "$US"). */
export const symbolOrder = (amount: string): string => amount.replace(/([A-Za-z][$£¥€])(?!\u200e)/g, '$1\u200e')

const decimalsOf = (currency: string) => (/^(KWD|BHD|OMR|JOD|TND)$/.test(currency) ? 3 : 2)

export function formatMoney(amount: number | string | null | undefined, currency: string | null | undefined, lang: Lang, opts: { compact?: boolean } = {}): string {
  const n = Number(amount)
  if (amount === null || amount === undefined || Number.isNaN(n)) return '—'
  const cur = (currency || '').toUpperCase()
  const locale = localeOf(lang)
  const decimals = decimalsOf(cur)
  const fractionDigits = opts.compact || Number.isInteger(n) ? 0 : decimals
  if (/^[A-Z]{3}$/.test(cur)) {
    try {
      return symbolOrder(new Intl.NumberFormat(locale, {
        style: 'currency', currency: cur, currencyDisplay: 'symbol',
        notation: opts.compact && Math.abs(n) >= 10000 ? 'compact' : 'standard',
        minimumFractionDigits: opts.compact && Math.abs(n) >= 10000 ? 0 : fractionDigits,
        maximumFractionDigits: opts.compact && Math.abs(n) >= 10000 ? 1 : decimals,
      }).format(n))
    } catch { /* unknown currency code */ }
  }
  let s: string
  try { s = new Intl.NumberFormat(locale, { maximumFractionDigits: decimals }).format(n) } catch { s = String(n) }
  return cur ? `${s} ${cur}` : s
}

/** Sum amounts per currency (deals of one pipeline may mix currencies). */
export function sumByCurrency(rows: { value: number | string; currency: string }[]): { currency: string; total: number }[] {
  const m = new Map<string, number>()
  for (const r of rows) m.set(r.currency, (m.get(r.currency) || 0) + (Number(r.value) || 0))
  return [...m.entries()].map(([currency, total]) => ({ currency, total: Math.round(total * 1000) / 1000 })).sort((a, b) => b.total - a.total)
}

export function useMoney() {
  const { lang } = useI18n()
  return (amount: number | string | null | undefined, currency: string | null | undefined, opts?: { compact?: boolean }) => formatMoney(amount, currency, lang, opts)
}
