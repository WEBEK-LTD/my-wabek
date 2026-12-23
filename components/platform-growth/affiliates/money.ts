import { symbolOrder } from '@/lib/symbol-order'
import { useCallback } from 'react'
import { useTranslation } from '@/hooks/useTranslation'
import { localeFor } from '@/lib/i18n-local'

/** Formats an amount in its currency in the UI language (Latin digits in Arabic). */
export function useMoney() {
  const { lang } = useTranslation()
  const locale = localeFor(lang)
  return useCallback((n: number | string | null | undefined, currency = 'USD') => {
    const v = Number(n) || 0
    try { return symbolOrder(new Intl.NumberFormat(locale, { style: 'currency', currency, currencyDisplay: 'narrowSymbol', maximumFractionDigits: 2 }).format(v)) } catch { return `${v.toFixed(2)} ${currency}` }
  }, [locale])
}
