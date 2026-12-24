import { useCallback } from 'react'
import { useI18n } from '@/i18n'
import { codeText } from '@/i18n/errors'
import { useFieldT } from '@/i18n/field'

/** The text for a refused change or photo: the code's own words, else what the server said. */
export function useReasonText() {
  const { lang, t } = useI18n()
  const f = useFieldT()
  return useCallback((code: string, said = '') => (code === 'photo_unreadable' ? f('fv_photo_unreadable')
    : codeText(code, {}, lang) || (lang === 'en' && (said || (/\s/.test(code) ? code : ''))) || t('error_generic')), [lang, t, f])
}
