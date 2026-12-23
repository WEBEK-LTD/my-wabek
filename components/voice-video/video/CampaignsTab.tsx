// AI videos → Campaigns: monthly stats and campaign progress.
import { useState } from 'react'
import { useMutation, useQueryClient, type UseQueryResult } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { EyeIcon, FilmIcon, PaperAirplaneIcon, PauseIcon, PlayIcon, PlusIcon, SparklesIcon, XMarkIcon } from '@heroicons/react/24/outline'
import { Badge, Button, Card, ConfirmDialog, EmptyState, ProgressBar, Skeleton, StatCard } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/voice-video/video'
import common from '@/locales/dashboard/voice-video/common'
import { sendErrorText } from '@/lib/send-error-text'
import { useUsd, useVvErrorText, type VvOverview } from '../shared'
import { campaignTone, type VideoCampaign } from './types'

type M = typeof messages.en

export function CampaignsTab({ o, q, canEdit, hasTemplates, onNew, onNewTemplate, onShowVideos }: {
  o: VvOverview; q: UseQueryResult<{ campaigns: VideoCampaign[] }>; canEdit: boolean; hasTemplates: boolean
  onNew: () => void; onNewTemplate: () => void; onShowVideos: (campaignId: string) => void
}) {
  const { t, lang, fmtNumber, fmtDate } = useT(messages)
  const { t: tc } = useT(common)
  const usd = useUsd()
  const qc = useQueryClient()
  const err = useVvErrorText()
  const [cancel, setCancel] = useState<VideoCampaign | null>(null)
  const act = useMutation(({ id, action }: { id: string; action: string }) => axios.patch(`/api/ai-videos/campaigns/${id}`, { action }), {
    onSuccess: () => { toast.success(t('action_done')); setCancel(null); qc.invalidateQueries('ai-campaigns'); qc.invalidateQueries('ai-videos') },
    onError: (e: unknown) => { toast.error(err(e)) },
  })
  const busy = (c: VideoCampaign, action: string) => act.isLoading && act.variables?.id === c.id && act.variables.action === action
  const list = q.data?.campaigns || []
  const usage = o.usage!.videos
  const sent = list.reduce((s, c) => s + c.counts.sent, 0)
  const viewed = list.reduce((s, c) => s + c.counts.viewed, 0)

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label={t('stat_videos')} value={fmtNumber(usage.used)} icon={FilmIcon} sub={usage.cap >= 0 ? t('of_cap', { cap: fmtNumber(usage.cap) }) : tc('unlimited')}
          progress={usage.cap > 0 ? Math.min(100, (usage.used / usage.cap) * 100) : undefined} />
        <StatCard label={t('stat_sent')} value={fmtNumber(sent)} icon={PaperAirplaneIcon} loading={q.isLoading} />
        <StatCard label={t('stat_viewed')} value={fmtNumber(viewed)} icon={EyeIcon} loading={q.isLoading} />
        <StatCard label={t('stat_rate')} value={sent ? `${fmtNumber(Math.round((viewed / sent) * 100))}%` : '—'} icon={SparklesIcon} loading={q.isLoading} />
      </div>

      {q.isLoading ? <Card><Skeleton lines={6} /></Card>
        : q.isError ? <Card><LoadError onRetry={() => q.refetch()} /></Card>
        : !list.length ? (
          <EmptyState variant="card" icon={FilmIcon} title={t('camp_empty_title')} description={t('camp_empty_desc')}
            action={canEdit ? (hasTemplates ? <Button icon={PlusIcon} onClick={onNew}>{t('new_campaign')}</Button> : <Button icon={PlusIcon} onClick={onNewTemplate}>{t('camp_needs_template')}</Button>) : undefined} />
        ) : (
          <div className="grid gap-3">
            {list.map(c => {
              const done = c.counts.sent + c.counts.failed + c.counts.unsent
              const total = Math.max(c.counts.total, 1)
              return (
                <Card key={c.id} className="flex flex-col gap-4">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="truncate font-semibold text-ink" dir="auto">{c.name}</h3>
                        <Badge tone={campaignTone(c.status)} size="sm" dot pulse={c.status === 'generating'}>{t(`cs_${c.status}` as keyof M)}</Badge>
                      </div>
                      <p className="mt-0.5 text-sm text-muted">
                        <span dir="auto">{c.template?.name || '—'}</span> · {fmtDate(c.created_at)} · {usd(c.cost_estimate)}
                      </p>
                    </div>
                    {canEdit && (
                      <div className="flex shrink-0 flex-wrap gap-2">
                        {c.actions.includes('send_all') && <Button size="sm" variant="secondary" icon={PaperAirplaneIcon} loading={busy(c, 'send_all')} onClick={() => act.mutate({ id: c.id, action: 'send_all' })}>{t('send_all')}</Button>}
                        {c.actions.includes('pause') && <Button size="sm" variant="ghost" icon={PauseIcon} loading={busy(c, 'pause')} onClick={() => act.mutate({ id: c.id, action: 'pause' })}>{t('pause')}</Button>}
                        {c.actions.includes('resume') && <Button size="sm" variant={c.pause_reason || c.counts.ready > 0 ? 'secondary' : 'ghost'} icon={PlayIcon} loading={busy(c, 'resume')} onClick={() => act.mutate({ id: c.id, action: 'resume' })}>{t('resume')}</Button>}
                        {c.actions.includes('cancel') && <Button size="sm" variant="ghost" icon={XMarkIcon} onClick={() => setCancel(c)}>{t('cancel_campaign')}</Button>}
                      </div>
                    )}
                  </div>
                  {c.status === 'paused' && (c.pause_reason || c.counts.ready > 0) && (
                    <p className="rounded-xl bg-warning-bg px-3 py-2 text-sm text-warning">{c.pause_reason ? `${sendErrorText(c.pause_reason, lang)} ${t('paused_sending')}` : t('paused_ready')}</p>
                  )}
                  {c.status === 'generating' && c.send_blocked_since && <p className="rounded-xl bg-warning-bg px-3 py-2 text-sm text-warning">{t('sending_waits')}</p>}
                  <ProgressBar value={done} max={total} size="sm" label={t('of_total', { done: fmtNumber(done), total: fmtNumber(c.counts.total) })} showValue={false} />
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted">
                    {c.counts.queued > 0 && <span>{t('p_queued', { n: fmtNumber(c.counts.queued) })}</span>}
                    {c.counts.rendering > 0 && <span className="text-brand-ink">{t('p_rendering', { n: fmtNumber(c.counts.rendering) })}</span>}
                    {c.counts.ready > 0 && <span>{t('p_ready', { n: fmtNumber(c.counts.ready) })}</span>}
                    <span className="text-success">{t('p_sent', { n: fmtNumber(c.counts.sent) })}</span>
                    <span>{t('p_viewed', { n: fmtNumber(c.counts.viewed) })}</span>
                    {c.counts.failed > 0 && <span className="text-danger">{t('p_failed', { n: fmtNumber(c.counts.failed) })}</span>}
                    {c.skipped_quota > 0 && <span className="text-warning">{t('p_skipped', { n: fmtNumber(c.skipped_quota) })}</span>}
                    <button type="button" className="ms-auto font-medium text-link hover:text-link-hover" onClick={() => onShowVideos(c.id)}>{t('view_videos')}</button>
                  </div>
                </Card>
              )
            })}
          </div>
        )}
      <ConfirmDialog open={!!cancel} onClose={() => setCancel(null)} onConfirm={() => { if (cancel) act.mutate({ id: cancel.id, action: 'cancel' }) }} loading={act.isLoading} destructive
        title={t('cancel_title')} description={t('cancel_desc')} confirmLabel={t('cancel_campaign')} />
    </div>
  )
}
