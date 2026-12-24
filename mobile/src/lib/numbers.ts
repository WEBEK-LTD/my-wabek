// Texts of WhatsApp numbers: what Meta refused, and what deleting a number does.
import { useEffect, useRef, type MutableRefObject } from 'react'
import en, { type Key } from '@/i18n/en'
import { useI18n } from '@/i18n'
import { api, ApiError } from './api'
import { useErrorText } from './useApi'
import type { NumberProblem } from './types'

/** `impact` of GET /api/whatsapp/instances/<id>?impact=1 */
export interface NumberImpact {
  campaigns_running: number
  campaigns_scheduled: number
  automations: number
  chatbots: number
  ai_replies: boolean
  conversations: number
}

type T = (key: Key, vars?: Record<string, string | number>) => string

/** What the owner reads before a number is deleted. `impact` null: never linked to a phone. */
export function removalText(t: T, impact: NumberImpact | null, fmt: (n: number) => string): string {
  if (!impact) return t('remove_never_linked')
  const n = (key: Key, count: number) => (count > 0 ? [t(key, { n: fmt(count) })] : [])
  const list = (title: Key, items: string[]) => [t(title), ...items.map(i => `• ${i}`)].join('\n')
  return [
    list('remove_stops', [
      t('remove_stops_send'),
      ...n('remove_stops_running', impact.campaigns_running),
      ...n('remove_stops_scheduled', impact.campaigns_scheduled),
      ...n('remove_stops_automations', impact.automations + impact.chatbots),
      ...(impact.ai_replies ? [t('remove_stops_ai')] : []),
    ]),
    list('remove_keeps', [t('remove_keeps_history', { n: fmt(impact.conversations) }), t('remove_keeps_work'), t('remove_keeps_back')]),
  ].join('\n\n')
}

export const problemKey = (p: Pick<NumberProblem, 'code'>): Key => {
  const key = `cp_${p.code}`
  return key in en ? (key as Key) : 'cp_other'
}

/** `refused` of /api/whatsapp/wa-web: why the phone that scanned a code was not linked. */
export interface LinkRefusal { code: string; name?: string | null }
export const refusalText = (t: T, r: LinkRefusal): string => {
  const key = `link_refused_${r.code}`
  return t(key in en ? (key as Key) : 'link_refused_connected_elsewhere', { name: r.name || '' })
}

/** Error text of the requests that connect, activate or delete a number. */
export function useNumberErrorText() {
  const { t } = useI18n()
  const errText = useErrorText()
  return (e: unknown): string => {
    if (!(e instanceof ApiError)) return errText(e)
    if (e.code === 'number_in_use') return t('err_number_in_use')
    if (e.code === 'delete_failed') return t('remove_failed')
    const code = e.code === 'meta_rejected' ? String(e.data.problem || 'other') : e.code
    return code && `cp_${code}` in en ? t(problemKey({ code })) : errText(e)
  }
}

/**
 * Leaving a linking screen before a phone was linked ends the attempt, so no
 * empty number stays behind (the server keeps a number that was linked before).
 * `keep`: true when the next screen goes on with the same attempt.
 */
export function useAbandon(instanceId: string | undefined, linked: boolean, keep?: MutableRefObject<boolean>) {
  const now = useRef({ instanceId, linked })
  now.current = { instanceId, linked }
  useEffect(() => () => {
    if (!now.current.instanceId || now.current.linked || keep?.current) return
    api('/api/whatsapp/wa-web', { method: 'POST', body: { action: 'abandon', instanceId: now.current.instanceId } }).catch(() => {})
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
}
