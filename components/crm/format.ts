// Money / date helpers for the CRM UI (locale-aware, Arabic keeps Latin digits).
import { useMemo } from 'react'
import { localeFor } from '@/lib/i18n-local'
import { useTranslation } from '@/hooks/useTranslation'

export function useMoney() {
  const { lang } = useTranslation()
  const locale = localeFor(lang)
  return useMemo(() => {
    const cache = new Map<string, Intl.NumberFormat>()
    const nf = (currency: string, compact: boolean) => {
      const k = `${currency}|${compact}`
      let f = cache.get(k)
      if (!f) {
        try {
          f = new Intl.NumberFormat(locale, {
            style: 'currency', currency, currencyDisplay: 'narrowSymbol',
            ...(compact ? { notation: 'compact', maximumFractionDigits: 1 } : { maximumFractionDigits: 2, minimumFractionDigits: 0 }),
          })
        } catch {
          f = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 })
        }
        cache.set(k, f)
      }
      return f
    }
    return {
      /** 12,500 US$ / ‎US$12,500 */
      money: (v: number | null | undefined, currency: string) => nf(currency || 'USD', false).format(Number(v) || 0),
      /** 12.5K */
      moneyCompact: (v: number | null | undefined, currency: string) => nf(currency || 'USD', Math.abs(Number(v) || 0) >= 10_000).format(Number(v) || 0),
    }
  }, [locale])
}

/** Today as YYYY-MM-DD in the viewer's time zone. */
export function todayISO(d = new Date()): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T12:00:00`)
  d.setDate(d.getDate() + n)
  return todayISO(d)
}

export function isOverdue(date: string | null | undefined, status: string): boolean {
  return !!date && status === 'open' && date < todayISO()
}

/** A YYYY-MM-DD date shown as a calendar date (no time-zone shift). */
export const dateOnly = (iso: string) => new Date(`${iso}T12:00:00`)
