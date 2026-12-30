// CRM AI in the mobile inbox: which features are on, insights per contact,
// transcripts / translations per message, the translation switch per contact.
// Same APIs as the web (components/ai-crm/inbox.tsx); the server gates every call.
import { useCallback, useEffect, useRef, useState } from 'react'
import { useScreenFocus } from '@/lib/layout'
import { api } from '../api'
import { useFeatures } from '../features'
import { aiFeatureOn, type Insight } from './logic'

export interface AiSettings {
  access?: { features?: Record<string, boolean>; autoSummary?: boolean }
  settings?: Record<string, unknown>
}

const AI_FLAGS = ['allow_ai_summary', 'allow_ai_sentiment', 'allow_ai_transcription', 'allow_ai_translation', 'allow_ai_agent']
let settingsCache: { at: number; value: AiSettings | null } | null = null

/** What CRM AI does for this account in the inbox (plan flag + account switch + feature switch). */
export function useInboxAi() {
  const { can, ready } = useFeatures()
  const planHasAi = ready && can({ feature: AI_FLAGS })
  const [s, setS] = useState<AiSettings | null>(settingsCache?.value ?? null)
  useEffect(() => {
    if (!planHasAi) return
    if (settingsCache && Date.now() - settingsCache.at < 5 * 60 * 1000) { setS(settingsCache.value); return }
    api<AiSettings>('/api/ai-crm/settings')
      .then(r => { settingsCache = { at: Date.now(), value: r }; setS(r) })
      // Not migrated / not allowed for this member: the AI pieces stay hidden.
      .catch(() => { settingsCache = { at: Date.now(), value: null }; setS(null) })
  }, [planHasAi])
  const on = (flag: string, feature: Parameters<typeof aiFeatureOn>[1], perm = 'inbox') => planHasAi && can({ feature: flag, perm }) && aiFeatureOn(s, feature)
  return {
    sentiment: on('allow_ai_sentiment', 'sentiment'),
    summary: on('allow_ai_summary', 'summary'),
    autoSummary: !!s?.access?.autoSummary && s?.settings?.summary_auto === true,
    transcription: on('allow_ai_transcription', 'transcription'),
    translation: on('allow_ai_translation', 'translation'),
    /** Reply suggestions (/api/ai/suggest) use the older allow_ai flag. */
    suggest: ready && can({ feature: 'allow_ai', perm: 'inbox' }),
    /** "Ask before reply" queue: the AI agent plan flag and the ai_agent team area. */
    review: ready && can({ feature: 'allow_ai_agent', perm: 'ai_agent' }),
  }
}

/** Polls `load` while the screen is focused; `key` change reloads at once. */
function usePolled<T>(key: string, load: (() => Promise<T>) | null, everyMs: number): T | null {
  const [v, setV] = useState<T | null>(null)
  const keyRef = useRef(key)
  keyRef.current = key
  const run = useCallback(() => {
    if (!load) return
    const k = key
    load().then(r => { if (keyRef.current === k) setV(r) }).catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  useEffect(() => { run() }, [run])
  useScreenFocus(useCallback(() => {
    const id = setInterval(run, everyMs)
    return () => clearInterval(id)
  }, [run, everyMs]))
  return v
}

/** Sentiment / intent per contact (GET /api/ai-crm/insights, up to 100 ids a request). */
export function useInsights(contactIds: string[], enabled: boolean): Record<string, Insight> {
  const ids = enabled ? Array.from(new Set(contactIds)) : []
  const parts = Array.from({ length: Math.ceil(ids.length / 100) }, (_, i) => ids.slice(i * 100, (i + 1) * 100).sort().join(','))
  const key = parts.join(',')
  const load = async (): Promise<Record<string, Insight>> => {
    const all = await Promise.all(parts.map(contact_ids => api<{ insights: Record<string, Insight> }>('/api/ai-crm/insights', { query: { contact_ids } })))
    return Object.assign({}, ...all.map(r => r.insights))
  }
  return usePolled(key, key ? load : null, 60000) || {}
}

export interface Annotation {
  message_id: string
  transcript?: string | null
  transcript_lang?: string | null
  transcript_status?: 'done' | 'failed' | 'too_large' | 'quota' | null
  translation?: string | null
  translation_lang?: string | null
  original_text?: string | null
  original_lang?: string | null
}

/** Transcripts and translations per message (GET /api/ai-crm/annotations, up to 200 ids a request). */
export function useAnnotations(messageIds: string[], enabled: boolean, nonce = 0): Record<string, Annotation> {
  const all = enabled ? messageIds.filter(id => !id.startsWith('local-')) : []
  const ids = all.slice(-200)
  const key = ids.join(',') + (ids.length ? `#${nonce}` : '')
  const r = usePolled(key, ids.length ? () => api<{ annotations: Record<string, Annotation> }>('/api/ai-crm/annotations', { query: { message_ids: ids.join(',') } }) : null, 20000)
  // Loaded history: once per page (and after something was transcribed or translated here), not again and again.
  const history = all.slice(0, -200)
  const historyKey = history.join(',') + (history.length ? `#${nonce}` : '')
  const [old, setOld] = useState<Record<string, Annotation>>({})
  useEffect(() => {
    if (!historyKey) return
    let live = true
    for (let i = 0; i < history.length; i += 200) {
      api<{ annotations: Record<string, Annotation> }>('/api/ai-crm/annotations', { query: { message_ids: history.slice(i, i + 200).join(',') } })
        .then(x => { if (live) setOld(prev => ({ ...prev, ...x.annotations })) }).catch(() => {})
    }
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [historyKey])
  return history.length ? { ...old, ...r?.annotations } : r?.annotations || {}
}

/** The per-contact live translation switch (stored on the server). */
export function useTranslatePref(contactId: string | null | undefined, enabled: boolean) {
  const [pref, setPref] = useState<{ enabled: boolean; customer_lang: string | null } | null>(null)
  useEffect(() => {
    if (!enabled || !contactId) { setPref(null); return }
    api<{ available?: boolean; enabled?: boolean; customer_lang?: string | null }>('/api/ai-crm/translate', { query: { contact_id: contactId } })
      .then(r => setPref(r.available === false ? null : { enabled: !!r.enabled, customer_lang: r.customer_lang || null }))
      .catch(() => setPref(null))
  }, [contactId, enabled])
  const set = useCallback(async (on: boolean) => {
    if (!contactId) return null
    const r = await api<{ enabled: boolean; customer_lang: string | null }>('/api/ai-crm/translate', { method: 'PUT', body: { contact_id: contactId, enabled: on } })
    setPref({ enabled: !!r.enabled, customer_lang: r.customer_lang || null })
    return r
  }, [contactId])
  return { pref, set }
}

export interface SummaryRow {
  id: string
  summary: string
  next_step: string | null
  key_points: string[] | null
  trigger: 'manual' | 'auto' | 'api'
  created_at: string
}
