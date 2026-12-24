import { useMemo } from 'react'
import { CALLING_CODES } from '@/lib/number-health/countries'

/** Options of the "country code for local numbers" select: countries by name in the UI language. */
export function useCountryCodes(locale: string, none: string): Array<{ value: string; label: string }> {
  return useMemo(() => {
    let names: Intl.DisplayNames | null = null
    try { names = new Intl.DisplayNames([locale, 'en'], { type: 'region' }) } catch { /* old browser */ }
    // The left-to-right mark keeps the plus in front of the code in Arabic.
    const list = CALLING_CODES.map(c => ({ value: c.code, label: `${names?.of(c.iso2) || c.iso2} \u200E+${c.code}` }))
    return [{ value: '', label: none }, ...list.sort((a, b) => a.label.localeCompare(b.label, locale))]
  }, [locale, none])
}
