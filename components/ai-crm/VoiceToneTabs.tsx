// AI page → Voice notes (searchable transcripts) and Writing style (tone profile).
import { useEffect, useState } from 'react'
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { ArrowPathIcon, ChatBubbleBottomCenterTextIcon, MicrophoneIcon, SparklesIcon, TrashIcon } from '@heroicons/react/24/outline'
import { Badge, Button, Card, CardHeader, ConfirmDialog, EmptyState, SearchInput, Skeleton } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { useT } from '@/lib/i18n-local'
import { contactLabel } from '@/lib/channels/phone-display'
import messages from '@/locales/dashboard/ai-crm/agent'
import { AiPlanLock, aiErrorCode, type AiSettingsResp } from './shared'

type Key = keyof typeof messages.en

interface TranscriptsResp {
  transcripts: { message_id: string; contact_id: string | null; transcript: string; transcript_lang: string | null; audio_seconds: number | null; created_at: string }[]
  contacts: { id: string; name: string | null; phone: string }[]; has_more: boolean
}

export function VoiceTab({ settings }: { settings: AiSettingsResp }) {
  const { t, fmtDateTime, fmtNumber } = useT(messages)
  const [q, setQ] = useState('')
  const [debounced, setDebounced] = useState('')
  useEffect(() => { const h = setTimeout(() => setDebounced(q.trim()), 350); return () => clearTimeout(h) }, [q])
  const r = useInfiniteQuery<TranscriptsResp>(['ai-transcripts', debounced],
    ({ pageParam }) => axios.get('/api/ai-crm/transcripts', { params: { q: debounced || undefined, before: pageParam } }).then(x => x.data),
    { getNextPageParam: last => (last.has_more ? last.transcripts[last.transcripts.length - 1]?.created_at : undefined), retry: false, enabled: settings.access.features.transcription })
  if (!settings.access.features.transcription) return <AiPlanLock title={t('f_transcription')} />
  const rows = (r.data?.pages || []).flatMap(p => p.transcripts)
  const contacts = (r.data?.pages || []).flatMap(p => p.contacts)

  return (
    <Card padding="none">
      <div className="border-b border-line-soft p-4">
        <SearchInput value={q} onChange={setQ} placeholder={t('voice_search')} aria-label={t('voice_search')} />
      </div>
      {r.isLoading ? <div className="p-5"><Skeleton lines={5} /></div>
        : r.isError ? <LoadError title={t('load_failed')} onRetry={() => r.refetch()} />
        : !rows.length ? <EmptyState icon={MicrophoneIcon} title={debounced ? t('voice_no_match') : t('voice_empty')} description={debounced ? undefined : t('voice_empty_desc')} />
        : (
          <>
            <ul className="divide-y divide-line-soft">
              {rows.map(x => {
                const c = contacts.find(y => y.id === x.contact_id)
                return (
                  <li key={x.message_id} className="flex gap-3 px-4 py-3 sm:px-5">
                    <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-gradient text-[#04282C]"><MicrophoneIcon className="h-4 w-4" aria-hidden="true" /></span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        {x.contact_id ? <a href={`/dashboard/chat?contact=${x.contact_id}`} className="truncate text-sm font-semibold text-ink hover:underline" dir="auto">{c ? contactLabel(c, '—') : '—'}</a> : null}
                        {x.audio_seconds ? <Badge size="sm" tone="neutral">{t('seconds', { n: fmtNumber(Math.round(x.audio_seconds)) })}</Badge> : null}
                        {x.transcript_lang && <Badge size="sm" tone="neutral">{x.transcript_lang.toUpperCase()}</Badge>}
                      </div>
                      <p className="mt-1 text-sm text-body" dir="auto">{x.transcript}</p>
                      <time dateTime={x.created_at} className="mt-1 block text-2xs text-muted tabular sm:hidden">{fmtDateTime(x.created_at)}</time>
                    </div>
                    <time dateTime={x.created_at} className="hidden shrink-0 text-xs text-muted tabular sm:block">{fmtDateTime(x.created_at)}</time>
                  </li>
                )
              })}
            </ul>
            {r.hasNextPage && <div className="flex justify-center border-t border-line-soft p-3"><Button size="sm" variant="secondary" loading={r.isFetchingNextPage} onClick={() => r.fetchNextPage()}>{t('load_more')}</Button></div>}
          </>
        )}
    </Card>
  )
}

interface ToneResp {
  profile: { status: 'none' | 'building' | 'ready' | 'error'; summary: string | null; traits: Record<string, string>; example_count: number; source_count: number; error: string | null; built_at: string | null } | null
  examples: { id: string; text: string; context: string | null }[]
}

export function ToneTab({ settings, canEdit }: { settings: AiSettingsResp; canEdit: boolean }) {
  const { t, fmtDate, fmtNumber } = useT(messages)
  const qc = useQueryClient()
  const [confirm, setConfirm] = useState(false)
  const q = useQuery<ToneResp>('ai-tone', () => axios.get('/api/ai-crm/tone').then(r => r.data), { retry: false, enabled: settings.access.features.tone })
  const build = useMutation(() => axios.post('/api/ai-crm/tone'), {
    onSuccess: r => { qc.setQueryData('ai-tone', r.data); toast.success(t('tone_built')) },
    onError: (e: unknown) => {
      const code = aiErrorCode(e)
      toast.error(code === 'not_enough_messages' ? t('tone_err_not_enough_messages') : t('tone_error'))
      qc.invalidateQueries('ai-tone')
    },
  })
  const forget = useMutation(() => axios.delete('/api/ai-crm/tone'), { onSuccess: () => { setConfirm(false); qc.invalidateQueries('ai-tone') } })

  if (!settings.access.features.tone) return <AiPlanLock title={t('f_tone')} />
  const on = settings.settings.enabled && settings.settings.tone_enabled
  const p = q.data?.profile
  const status = build.isLoading ? 'building' : p?.status || 'none'

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
      <Card>
        <CardHeader className="!p-0" title={t('tone_title')} icon={ChatBubbleBottomCenterTextIcon}
          action={<Badge tone={status === 'ready' ? 'success' : status === 'error' ? 'danger' : status === 'building' ? 'warning' : 'neutral'} dot pulse={status === 'building'}>{t(`tone_${status === 'building' ? 'building' : status}` as Key)}</Badge>} />
        <p className="mt-2 text-sm text-muted">{t('tone_desc')}</p>
        {!on && <p className="mt-4 rounded-xl bg-surface-2 px-3 py-2 text-sm text-muted">{t('tone_optin')}</p>}
        {q.isLoading ? <Skeleton className="mt-5" lines={4} /> : q.isError ? <LoadError title={t('load_failed')} onRetry={() => q.refetch()} /> : p?.status === 'ready' && p.summary ? (
          <div className="mt-5 space-y-4">
            <p className="text-sm leading-relaxed text-body" dir="auto">{p.summary}</p>
            {Object.keys(p.traits || {}).length > 0 && (
              <dl className="grid gap-2 sm:grid-cols-2">
                {Object.entries(p.traits).map(([k, v]) => (
                  <div key={k} className="rounded-xl bg-surface-2 px-3 py-2">
                    <dt className="text-2xs font-semibold uppercase tracking-wide text-muted">{`t_${k}` in messages.en ? t(`t_${k}` as Key) : k}</dt>
                    <dd className="text-sm text-ink" dir="auto">{v}</dd>
                  </div>
                ))}
              </dl>
            )}
            {p.built_at && <p className="text-xs text-muted">{t('tone_from', { n: fmtNumber(p.source_count), date: fmtDate(p.built_at) })}</p>}
          </div>
        ) : p?.status === 'error' ? (
          <p className="mt-5 text-sm text-danger">{p.error === 'not_enough_messages' ? t('tone_err_not_enough_messages') : t('tone_error')}</p>
        ) : null}
        {canEdit && (
          <div className="mt-6 flex flex-wrap gap-2">
            <Button icon={p?.status === 'ready' ? ArrowPathIcon : SparklesIcon} loading={build.isLoading} disabled={!on} onClick={() => build.mutate()}>{p?.status === 'ready' ? t('tone_rebuild') : t('tone_build')}</Button>
            {p && p.status !== 'none' && <Button variant="ghost" icon={TrashIcon} onClick={() => setConfirm(true)}>{t('tone_forget')}</Button>}
          </div>
        )}
      </Card>
      <Card padding="none" className="h-fit">
        <div className="p-5 pb-3"><h3 className="font-semibold text-ink">{t('tone_examples')}</h3></div>
        {!q.data?.examples?.length ? <p className="px-5 pb-5 text-sm text-muted">{t('tone_none')}</p> : (
          <ul className="space-y-3 px-5 pb-5">
            {q.data.examples.map(e => (
              <li key={e.id}>
                {e.context && <p className="mb-1 truncate text-2xs text-muted" dir="auto">{t('tone_answering', { text: e.context })}</p>}
                <p className="w-fit max-w-full rounded-[18px] rounded-se-md bg-chip px-3.5 py-2 text-sm text-ink ms-auto" dir="auto">{e.text}</p>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <ConfirmDialog open={confirm} onClose={() => setConfirm(false)} onConfirm={() => forget.mutate()} loading={forget.isLoading} destructive
        title={t('tone_forget')} description={t('tone_forget_confirm')} confirmLabel={t('tone_forget')} />
    </div>
  )
}
