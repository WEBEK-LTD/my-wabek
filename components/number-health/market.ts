import { useMemo } from 'react'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/number-health/costs'
import { NAMED_MARKETS } from '@/lib/number-health/countries'

/** Display name of a Meta pricing market: the country in the UI language, or the regional market name. */
export function useMarketName() {
  const { t, locale } = useT(messages)
  return useMemo(() => {
    let dn: Intl.DisplayNames | null = null
    try { dn = new Intl.DisplayNames([locale], { type: 'region' }) } catch { dn = null }
    return (m: string) => ((NAMED_MARKETS as readonly string[]).includes(m) ? (dn?.of(m) || m) : t(`m_${m}` as never))
  }, [locale, t])
}
