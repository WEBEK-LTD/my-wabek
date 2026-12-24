import { useCallback } from 'react'
import { useI18n } from '@/i18n'
import { useInboxT, type InboxKey } from '@/i18n/inbox'
import { phoneKind } from './digits'

/** Writes a customer's phone value for people: "+966…", "Instagram", "Hidden number" or nothing. */
export function usePhone() {
  const { t } = useI18n()
  const ti = useInboxT()
  const phoneText = useCallback((p: string | null | undefined): string => {
    const k = phoneKind(p)
    return k.kind === 'number' ? k.text : k.kind === 'channel' ? ti(`ib_ch_${k.channel}` as InboxKey) : k.kind === 'hidden' ? t('hidden_number') : ''
  }, [t, ti])
  /** The customer's name, else what their phone value says, else `fallback`. */
  const who = useCallback((name: string | null | undefined, p: string | null | undefined, fallback = '—'): string => name?.trim() || phoneText(p) || fallback, [phoneText])
  return { phoneText, who }
}
