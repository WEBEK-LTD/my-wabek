// CRM AI layer of the inbox (pages/dashboard/chat.tsx): voice-note transcripts
// and translations under the bubbles, live translation of the conversation,
// sentiment / buying-intent badges and filters in the conversation list.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { ArrowPathIcon, LanguageIcon, MicrophoneIcon, PauseIcon } from '@heroicons/react/24/outline'
import { Badge, Button, Tooltip, cn } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import type { AiPause } from '@/lib/ai-crm/pause'
import { useTranslation } from '@/hooks/useTranslation'
import common from '@/locales/dashboard/ai-crm/common'
import { IntentBadge, SentimentBadge, aiErrorCode, aiOn, useAiSettings, usePauseReason, useWaitLabel } from './shared'

export interface Annotation {
  message_id: string; transcript: string | null; transcript_lang: string | null; transcript_status: string | null; audio_seconds: number | null
  translation: string | null; translation_lang: string | null; original_text: string | null; original_lang: string | null
}
interface InsightLite { sentiment: string | null; intent: string | null }
interface TranslatePref { available: boolean; enabled: boolean; customer_lang: string | null }
interface Msg { id: string; direction: string; type?: string; content?: string | null; media_url?: string | null }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const isAudio = (m: Msg) => m.type === 'ptt' || m.type === 'audio'

/** Language name in the reader's UI language (Intl), falling back to the code. */
function useLangName() {
  const { lang } = useTranslation()
  return useCallback((code: string | null | undefined) => {
    if (!code) return ''
    try { return new Intl.DisplayNames([lang], { type: 'language' }).of(code) || code } catch { return code }
  }, [lang])
}

export function useInboxAi(p: { contactId: string | null | undefined; conversationId: string | null | undefined; messages: Msg[]; conversations: { contact_id?: string | null; status?: string | null }[]; canEdit: boolean }) {
  const { t } = useT(common)
  const { lang } = useTranslation()
  const langName = useLangName()
  const qc = useQueryClient()
  const settings = useAiSettings()
  const d = settings.data
  const transcriptionOn = aiOn(d, 'transcription')
  const translationOn = aiOn(d, 'translation')
  const sentimentOn = aiOn(d, 'sentiment')

  // Translation preference of the open conversation
  const loadPref = (contactId: string | null | undefined): Promise<TranslatePref> => axios.get('/api/ai-crm/translate', { params: { contact_id: contactId } }).then(r => r.data)
  const pref = useQuery<TranslatePref>(['ai-translate-pref', p.contactId], () => loadPref(p.contactId),
    { enabled: !!p.contactId && !!d && d.access.features.translation, retry: false, staleTime: 60_000 })
  const translating = !!pref.data?.enabled

  // Annotations of the thread (transcripts, translations, originals)
  const ids = useMemo(() => p.messages.filter(m => UUID.test(String(m.id)) && (isAudio(m) || m.direction === 'outbound' || translating)).map(m => m.id).slice(-200), [p.messages, translating])
  const key = ids.join(',')
  const ann = useQuery<{ annotations: Record<string, Annotation> }>(['ai-annotations', key],
    () => axios.get('/api/ai-crm/annotations', { params: { message_ids: key } }).then(r => r.data),
    { enabled: !!d && (transcriptionOn || translationOn) && ids.length > 0, retry: false, keepPreviousData: true, refetchInterval: 20_000 })
  const annotations = ann.data?.annotations || {}

  // Inbound messages without a translation into the agent's language → translate (batched, cached server-side).
  // Each is asked for once; after a failure the messages on screen wait until translation is switched on again.
  const requested = useRef(new Set<string>())
  const skip = (list: string[]) => list.forEach(id => requested.current.add(`${lang}:${id}`))
  useEffect(() => {
    if (!translating || !ann.data) return
    const todo = p.messages.filter(m => m.direction === 'inbound' && UUID.test(String(m.id)) && !requested.current.has(`${lang}:${m.id}`)
      && !(annotations[m.id]?.translation && annotations[m.id]?.translation_lang === lang)
      && (isAudio(m) ? !!annotations[m.id]?.transcript : !!String(m.content || '').trim() && !/^\[[a-z]+\]$/i.test(String(m.content || '').trim())))
      .slice(-20).map(m => m.id)
    if (!todo.length) return
    skip(todo)
    axios.post('/api/ai-crm/translate', { mode: 'inbound', message_ids: todo, target: lang })
      .then(r => {
        qc.invalidateQueries(['ai-annotations'])
        if (r.data.failed?.length) toast.error(t('translate_in_failed'))
      })
      .catch(e => {
        skip(p.messages.map(m => m.id))
        toast.error(aiErrorCode(e) === 'quota_exceeded' ? t('quota') : t('translate_in_failed'))
      })
  }, [translating, ann.data, p.messages, lang]) // eslint-disable-line react-hooks/exhaustive-deps

  // Conversation list badges (sorted: a conversation that moves up is no new request)
  const contactIds = useMemo(() => Array.from(new Set(p.conversations.map(c => c.contact_id).filter((x): x is string => !!x && UUID.test(x)))).sort(), [p.conversations])
  const ins = useQuery<Record<string, InsightLite>>(['ai-insights-list', contactIds.join(',')], async () => {
    // The API takes 100 contacts at a time.
    const parts = Array.from({ length: Math.ceil(contactIds.length / 100) }, (_, i) => contactIds.slice(i * 100, i * 100 + 100))
    const maps = await Promise.all(parts.map(ids => axios.get('/api/ai-crm/insights', { params: { contact_ids: ids.join(',') } }).then(r => r.data.insights)))
    return Object.assign({}, ...maps)
  }, { enabled: sentimentOn && contactIds.length > 0, retry: false, keepPreviousData: true, staleTime: 60_000 })
  const insights = ins.data || {}

  // AI paused for this customer (hand-off, or switched off by the team). Resolving the conversation can end it.
  const status = p.conversations.filter(c => c.contact_id && c.contact_id === p.contactId).map(c => c.status).join()
  const pauseKey = ['ai-pause', p.contactId, p.conversationId, status]
  const pause = useQuery<AiPause>(pauseKey,
    () => axios.get('/api/ai/opt-out', { params: { contact_id: p.contactId, conversation_id: p.conversationId } }).then(r => r.data),
    { enabled: !!p.contactId, retry: false, refetchInterval: 30_000 })
  // An answer of the team stops the AI, its own answer after the wait brings it back: shown at once.
  const lastOut = [...p.messages].reverse().find(m => m.direction === 'outbound' && UUID.test(String(m.id)))?.id
  useEffect(() => { if (lastOut) qc.invalidateQueries(['ai-pause', p.contactId]) }, [lastOut]) // eslint-disable-line react-hooks/exhaustive-deps
  const resumeAi = async () => {
    try {
      await axios.post('/api/ai/opt-out', { contact_id: p.contactId, conversation_id: p.conversationId, opted_out: false })
      qc.setQueryData<AiPause>(pauseKey, { opted_out: false, reason: null, until_resolved: false, staff: null })
      toast.success(t('ai_resumed'))
    } catch { toast.error(t('failed')) }
  }

  const toggleTranslation = async () => {
    if (!p.contactId) return
    try {
      const { data } = await axios.put('/api/ai-crm/translate', { contact_id: p.contactId, enabled: !translating })
      requested.current.clear()
      qc.setQueryData(['ai-translate-pref', p.contactId], { available: true, enabled: data.enabled, customer_lang: data.customer_lang })
      if (data.enabled && !data.customer_lang) toast(t('translate_unknown'))
      else toast.success(data.enabled ? t('translate_on_toast', { lang: langName(data.customer_lang) }) : t('translate_off_toast'))
    } catch (e) {
      toast.error(aiErrorCode(e) === 'plan_feature' ? t('translate_upgrade') : t('failed'))
    }
  }

  /**
   * The reply to `contactId` (another conversation may be open when it is ready):
   * translated to the customer's language when live translation is on. Null when
   * translation fails, and `failed` gets the reason — the caller then sends
   * nothing and keeps the text in the composer.
   */
  const prepareOutgoing = async (text: string, contactId: string, failed: (reason: string) => void): Promise<{ text: string; original: string | null; lang: string | null } | null> => {
    const asTyped = { text, original: null, lang: null }
    if (d && !d.access.features.translation) return asTyped
    // Waits for the setting of a conversation that was opened a moment ago.
    const to = await qc.fetchQuery(['ai-translate-pref', contactId], () => loadPref(contactId), { staleTime: Infinity }).catch(() => null)
    if (!to?.enabled || !to.customer_lang || to.customer_lang === lang) return asTyped
    try {
      const { data } = await axios.post('/api/ai-crm/translate', { mode: 'outbound', contact_id: contactId, text, target: to.customer_lang })
      return { text: String(data.text), original: text, lang: String(data.lang) }
    } catch (e) {
      const code = aiErrorCode(e)
      failed(t(code === 'quota_exceeded' ? 'quota' : code === 'too_long' ? 'translate_too_long' : 'translate_failed'))
      return null
    }
  }
  /** `sent`: the WhatsApp message id, or our own id of a message on another channel. */
  const recordOriginal = (sent: { wa_message_id?: string; id?: string }, prepared: { original: string | null; lang: string | null }) => {
    if (!(sent.wa_message_id || sent.id) || !prepared.original || !prepared.lang) return
    axios.post('/api/ai-crm/annotations', { wa_message_id: sent.wa_message_id, message_id: sent.id, original: prepared.original, original_lang: lang, translation_lang: prepared.lang })
      .then(() => qc.invalidateQueries(['ai-annotations'])).catch(() => {})
  }

  const transcribe = async (messageId: string) => {
    try {
      await axios.post('/api/ai-crm/transcribe', { message_id: messageId })
      qc.invalidateQueries(['ai-annotations'])
    } catch (e) {
      const code = aiErrorCode(e)
      toast.error(code === 'quota' || code === 'quota_exceeded' ? t('quota') : code === 'too_large' ? t('too_large') : code === 'not_configured' ? t('not_configured') : t('transcribe_failed'))
    }
  }

  return {
    ready: !!d, transcriptionOn, translationAvailable: !!d?.access.features.translation && !!d?.settings.enabled && !!d?.settings.translation_enabled,
    translating, customerLang: pref.data?.customer_lang || null, annotations, insights, sentimentOn,
    toggleTranslation, prepareOutgoing, recordOriginal, transcribe, canEdit: p.canEdit, langName, pause: pause.data, resumeAi,
  }
}

export type InboxAi = ReturnType<typeof useInboxAi>

/** Transcript / translation / original under a message bubble. */
export function MessageAiExtra({ msg, ai }: { msg: Msg; ai: InboxAi }) {
  const { t } = useT(common)
  const { lang } = useTranslation()
  const [showOriginal, setShowOriginal] = useState(false)
  const [busy, setBusy] = useState(false)
  const a = ai.annotations[msg.id]
  const out: React.ReactNode[] = []

  if (isAudio(msg) && ai.transcriptionOn && UUID.test(String(msg.id))) {
    if (a?.transcript) {
      out.push(
        <div key="tr" className="mt-1.5 border-t border-line-soft pt-1.5">
          <p className="flex items-center gap-1 text-[10.5px] font-semibold uppercase tracking-wide text-muted"><MicrophoneIcon className="h-3 w-3" aria-hidden="true" />{t('transcript')}</p>
          <p className="whitespace-pre-wrap break-words text-[13px] leading-relaxed text-body" dir="auto">{a.transcript}</p>
        </div>,
      )
    } else if (msg.direction === 'inbound') {
      const st = a?.transcript_status
      out.push(
        <div key="tr" className="mt-1.5 flex items-center gap-2 border-t border-line-soft pt-1.5 text-[11.5px] text-muted">
          <MicrophoneIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{st === 'too_large' ? t('too_large') : st === 'quota' ? t('quota_short') : st === 'failed' ? t('transcribe_failed') : t('transcribing')}</span>
          {ai.canEdit && (st === 'failed' || st === 'quota' || !st) && (
            <button type="button" disabled={busy} onClick={async () => { setBusy(true); await ai.transcribe(msg.id); setBusy(false) }}
              className="inline-flex items-center gap-1 font-medium text-link hover:underline disabled:opacity-50">
              <ArrowPathIcon className={cn('h-3 w-3', busy && 'animate-spin')} aria-hidden="true" />{t('transcribe')}
            </button>
          )}
        </div>,
      )
    }
  }
  if (msg.direction === 'inbound' && ai.translating && a?.translation && a.translation_lang === lang && a.original_lang !== lang) {
    out.push(
      <div key="tl" className="mt-1.5 border-t border-dashed border-line pt-1.5">
        <p className="flex items-center gap-1 text-[10.5px] font-semibold uppercase tracking-wide text-violet"><LanguageIcon className="h-3 w-3" aria-hidden="true" />{a.original_lang ? t('translated_from', { lang: ai.langName(a.original_lang) }) : t('translation')}</p>
        <p className="whitespace-pre-wrap break-words text-[13px] leading-relaxed text-ink" dir="auto">{a.translation}</p>
      </div>,
    )
  }
  if (msg.direction === 'outbound' && a?.original_text) {
    out.push(
      <div key="og" className="mt-1.5 border-t border-dashed border-line pt-1">
        <button type="button" onClick={() => setShowOriginal(v => !v)} aria-expanded={showOriginal} className="inline-flex items-center gap-1 text-[10.5px] font-semibold uppercase tracking-wide text-violet hover:underline">
          <LanguageIcon className="h-3 w-3" aria-hidden="true" />{showOriginal ? t('hide_original') : t('show_original')}
        </button>
        {showOriginal && <p className="whitespace-pre-wrap break-words text-[13px] leading-relaxed text-body" dir="auto">{a.original_text}</p>}
      </div>,
    )
  }
  return out.length ? <>{out}</> : null
}

/** Translate toggle for the conversation header. */
export function TranslateToggle({ ai }: { ai: InboxAi }) {
  const { t } = useT(common)
  if (!ai.translationAvailable) return null
  const label = ai.translating ? t('translate_off') : t('translate_on')
  return (
    <Tooltip content={ai.translating && ai.customerLang ? `${label} · ${ai.langName(ai.customerLang)}` : `${label} — ${t('translate_hint')}`}>
      <Button size="icon-sm" variant={ai.translating ? 'secondary' : 'ghost'} icon={LanguageIcon} aria-label={label} aria-pressed={ai.translating} disabled={!ai.canEdit} onClick={ai.toggleTranslation} />
    </Tooltip>
  )
}

/** Line under the conversation header while the AI is paused for the customer: why, and the way back. */
export function AiPausedBar({ ai }: { ai: InboxAi }) {
  const { t } = useT(common)
  const reasonText = usePauseReason()
  const duration = useWaitLabel()
  const [busy, setBusy] = useState(false)
  const staff = ai.pause?.staff
  if (!ai.pause || (!ai.pause.opted_out && !staff)) return null
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-line-soft px-3 py-2 text-xs text-muted sm:px-4">
      <Badge tone="violet" icon={PauseIcon}>{[t('ai_paused'), staff ? t('paused_staff') : reasonText(ai.pause.reason)].filter(Boolean).join(' · ')}</Badge>
      {ai.pause.until_resolved && <span>{t('ai_paused_resolve')}</span>}
      {staff && <span>{staff.wait_minutes ? t('ai_staff_wait', { time: duration(staff.wait_minutes) }) : t('ai_paused_resolve')}</span>}
      {ai.canEdit && (
        <Button size="xs" variant="secondary" loading={busy} onClick={async () => { setBusy(true); await ai.resumeAi(); setBusy(false) }} className="ms-auto">{t('ai_resume')}</Button>
      )}
    </div>
  )
}

/** Small badges for a conversation row. */
export function ConversationAiBadges({ ai, contactId }: { ai: InboxAi; contactId: string | null | undefined }) {
  const ins = contactId ? ai.insights[contactId] : null
  if (!ins) return null
  const showS = ins.sentiment === 'negative' || ins.sentiment === 'angry'
  return (
    <>
      {showS && <SentimentBadge value={ins.sentiment} />}
      <IntentBadge value={ins.intent} short />
    </>
  )
}

/** Values of the `ai` parameter of GET /api/inbox. */
export type MoodFilter = '' | 'unhappy' | 'hot'

/** "Unhappy" / "Hot leads" filters for the conversation list. The server applies them; `matches` checks a loaded row when it could not. */
export function useAiInboxFilters(ai: InboxAi, mood: MoodFilter, setMood: (m: MoodFilter) => void) {
  const { t } = useT(common)
  const matches = (contactId: string | null | undefined) => {
    if (!mood || !ai.sentimentOn) return true
    const i = contactId ? ai.insights[contactId] : null
    if (!i) return false
    return mood === 'unhappy' ? i.sentiment === 'negative' || i.sentiment === 'angry' : i.intent === 'high'
  }
  const chips = ai.sentimentOn ? ([['unhappy', t('filter_negative')], ['hot', t('filter_hot')]] as const).map(([id, label]) => ({
    id, label, active: mood === id, onToggle: () => setMood(mood === id ? '' : id),
  })) : []
  return { matches, chips }
}
