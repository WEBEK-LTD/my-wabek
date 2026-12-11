// Currency conversion for reports. Rates come from commerce settings
// (commerce_settings.fx_rates: units of X per 1 commerce base currency).
import { rateFor, roundMoney } from '@/lib/commerce/money'
import type { Converter } from './sales'

/**
 * amount in X → report currency R through the commerce base B:
 *   amount / rate(X) * rate(R). null when a rate is missing.
 */
export function makeConverter(reportCurrency: string, commerceBase: string, rates: Record<string, unknown> | null | undefined): Converter {
  const R = String(reportCurrency || 'USD').toUpperCase()
  const B = String(commerceBase || R).toUpperCase()
  const rR = rateFor(R, B, rates)
  return (amount: number, currency: string) => {
    const X = String(currency || R).toUpperCase()
    if (X === R) return amount
    const rX = rateFor(X, B, rates)
    if (rX === null || rR === null) return null
    return roundMoney((amount / rX) * rR, R)
  }
}
