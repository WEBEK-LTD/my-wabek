import { useCallback } from 'react'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/deals/deals'
import { apiError } from '@/components/analytics/format'
import { errCode, errData } from './hooks'

/** Translated text for a CRM API error ({ code } from lib/crm/deals.ts), else the generic API error text. */
export function useCrmErrorText() {
  const { t, fmtNumber } = useT(messages)
  return useCallback((e: unknown, fallback: string) => {
    const code = errCode(e)
    const d = errData(e)
    const limit = typeof d.limit === 'number' ? fmtNumber(d.limit) : ''
    switch (code) {
      case 'plan_limit_open_deals': return t('err_plan_open_deals', { n: limit })
      case 'plan_limit_pipelines': return t('err_plan_pipelines', { n: limit })
      case 'crm_disabled': return t('err_crm_disabled')
      case 'stage_limit': return t('err_stage_limit', { n: typeof d.max === 'number' ? d.max : 20 })
      case 'last_stage': return t('err_last_pipeline')
      case 'hidden_deals': return t('err_hidden_deals', { n: typeof d.hidden === 'number' ? fmtNumber(d.hidden) : '' })
      case 'unavailable': return t('err_unavailable')
      case 'member_forbidden': return t('err_forbidden')
      case 'invalid': return t('err_invalid')
      default: return apiError(e, fallback)
    }
  }, [t, fmtNumber])
}
