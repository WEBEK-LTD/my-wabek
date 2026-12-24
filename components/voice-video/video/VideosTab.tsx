// AI videos → Videos: every generated video, its status, views and actions.
import { useMemo } from 'react'
import { useInfiniteQuery, useMutation, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { ArrowPathIcon, ArrowTopRightOnSquareIcon, EyeIcon, FilmIcon, PaperAirplaneIcon } from '@heroicons/react/24/outline'
import { Badge, Button, Card, EmptyState, Select, Skeleton } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/voice-video/video'
import common from '@/locales/dashboard/voice-video/common'
import { failureReason } from '@/lib/message-logs/reasons'
import { sendErrorText } from '@/lib/send-error-text'
import { OVERVIEW_KEY, useVvErrorText } from '../shared'
import { videoTone, type VideoCampaign, type VideoItem } from './types'

type M = typeof messages.en
const STATUSES = ['queued', 'rendering', 'ready', 'sent', 'failed', 'cancelled'] as const

export function VideosTab({ campaigns, campaignId, setCampaignId, status, setStatus, canEdit }: {
  campaigns: VideoCampaign[]; campaignId: string; setCampaignId: (v: string) => void; status: string; setStatus: (v: string) => void; canEdit: boolean
}) {
  const { t, lang, fmtNumber, fmtRelative, fmtDateTime } = useT(messages)
  const { t: tc } = useT(common)
  const qc = useQueryClient()
  const err = useVvErrorText()
  /** Why a video could not be made (a code of ours), else why WhatsApp did not take it. */
  const reason = (code: string) => {
    const key = `ve_${code}` as keyof M
    if (key in messages.en) return t(key)
    // A text we don't know comes from the avatar provider.
    return failureReason(code, code) === 'unknown' ? t('ve_other', { error: code }) : sendErrorText(code, lang)
  }
  const q = useInfiniteQuery<{ videos: VideoItem[]; next_before: string | null }>(['ai-videos', campaignId, status], ({ pageParam }) => axios.get('/api/ai-videos/videos', {
    params: { campaign_id: campaignId || undefined, status: status || undefined, before: pageParam || undefined },
  }).then(r => r.data), { getNextPageParam: l => l.next_before || undefined, keepPreviousData: true, retry: false, refetchInterval: 15_000 })
  const list = useMemo(() => (q.data?.pages || []).flatMap(p => p.videos), [q.data])
  const act = useMutation(({ id, action }: { id: string; action: 'send' | 'retry' }) => axios.post(`/api/ai-videos/videos/${id}`, { action }).then(() => action), {
    onSuccess: a => { toast.success(a === 'send' ? t('sent_ok') : t('retried')); qc.invalidateQueries('ai-videos'); qc.invalidateQueries('ai-campaigns'); qc.invalidateQueries(OVERVIEW_KEY) },
    onError: (e: unknown) => {
      const detail = (e as { response?: { data?: { code?: string; detail?: string | null } } })?.response?.data
      toast.error(detail?.code === 'send_failed' && detail.detail ? reason(detail.detail) : err(e))
      qc.invalidateQueries('ai-videos')
    },
  })

  return (
    <Card padding="none">
      <div className="grid grid-cols-2 gap-2 px-5 py-4 sm:flex sm:px-6">
        <Select size="sm" aria-label={t('filter_all_campaigns')} value={campaignId} onChange={e => setCampaignId(e.target.value)}
          options={[{ value: '', label: t('filter_all_campaigns') }, ...campaigns.map(c => ({ value: c.id, label: c.name }))]} />
        <Select size="sm" aria-label={t('filter_all_status')} value={status} onChange={e => setStatus(e.target.value)}
          options={[{ value: '', label: t('filter_all_status') }, ...STATUSES.map(s => ({ value: s, label: t(`vs_${s}` as keyof M) }))]} />
      </div>
      {q.isLoading ? <div className="border-t border-line-soft p-5"><Skeleton lines={6} /></div>
        : q.isError ? <div className="border-t border-line-soft"><LoadError onRetry={() => q.refetch()} /></div>
        : !list.length ? <div className="border-t border-line-soft"><EmptyState icon={FilmIcon} title={t('vid_empty_title')} description={t('vid_empty_desc')} /></div>
        : (
          <ul className="divide-y divide-line-soft border-t border-line-soft">
            {list.map(v => (
              <li key={v.id} className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:px-6">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate font-medium text-ink" dir="auto">{v.customer_name || t('unnamed')}</span>
                    <Badge size="sm" tone={videoTone(v.status)} dot pulse={v.status === 'rendering' || v.status === 'sending'}>{t(`vs_${v.status}` as keyof M)}</Badge>
                    {v.ai_generated && <Badge size="sm" tone="violet">{t('ai_label')}</Badge>}
                  </div>
                  <p className="mt-0.5 text-xs text-muted">
                    <span dir="ltr">{v.phone ? `+${v.phone.replace(/^\+/, '')}` : t('no_phone')}</span>
                    {' · '}<span title={fmtDateTime(v.created_at)}>{fmtRelative(v.created_at)}</span>
                    {v.sent_at && <> · {t('vs_sent')} {fmtRelative(v.sent_at)}</>}
                  </p>
                  {v.status === 'failed' && v.error && <p className="mt-0.5 text-xs text-danger">{reason(v.error)}</p>}
                  {v.status !== 'failed' && v.error && <p className="mt-0.5 text-xs text-warning">{reason(v.error)}</p>}
                </div>
                <div className="flex items-center gap-2 text-sm text-muted sm:w-44 sm:justify-end">
                  <EyeIcon className="h-4 w-4" aria-hidden="true" />
                  <span>{v.views ? t('views_plays', { views: fmtNumber(v.views), plays: fmtNumber(v.plays) }) : t('never_viewed')}</span>
                </div>
                <div className="flex shrink-0 flex-wrap gap-2">
                  {['ready', 'sending', 'sent'].includes(v.status) && (
                    <Button size="sm" variant="ghost" icon={ArrowTopRightOnSquareIcon} href={`/v/${v.view_token}`} external aria-label={t('open_page')}>{t('open_page')}</Button>
                  )}
                  {canEdit && v.phone && (v.status === 'ready' || v.status === 'sent') && (
                    <Button size="sm" variant="secondary" icon={PaperAirplaneIcon} loading={act.isLoading && act.variables?.id === v.id} onClick={() => act.mutate({ id: v.id, action: 'send' })}>{v.status === 'sent' ? t('resend') : t('send_now')}</Button>
                  )}
                  {canEdit && v.status === 'failed' && (
                    <Button size="sm" variant="secondary" icon={ArrowPathIcon} loading={act.isLoading && act.variables?.id === v.id} onClick={() => act.mutate({ id: v.id, action: 'retry' })}>{t('retry_render')}</Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      {q.hasNextPage && (
        <div className="border-t border-line-soft px-5 py-3 text-center sm:px-6">
          <Button size="sm" variant="ghost" loading={q.isFetchingNextPage} onClick={() => q.fetchNextPage()}>{tc('load_more')}</Button>
        </div>
      )}
    </Card>
  )
}
