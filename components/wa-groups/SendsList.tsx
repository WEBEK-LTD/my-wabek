// Sends to several groups, with progress.
import axios from 'axios'
import toast from 'react-hot-toast'
import { useQuery } from 'react-query'
import { PaperAirplaneIcon, PaperClipIcon } from '@heroicons/react/24/outline'
import { Badge, Button, Card, EmptyState, ProgressBar, Skeleton } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/channels/groups'
import { groupsError, type SendJob } from './shared'

const TONE = { queued: 'neutral', sending: 'info', done: 'success', failed: 'danger', cancelled: 'neutral' } as const

export function SendsList({ instanceId, canEdit, onNew }: { instanceId: string; canEdit: boolean; onNew?: () => void }) {
  const { t, fmtNumber, fmtRelative } = useT(messages)
  const { data, isLoading, error, refetch } = useQuery<{ sends: SendJob[] }>(['wa-group-sends', instanceId],
    () => axios.get('/api/wa-groups/sends', { params: { instance_id: instanceId } }).then(r => r.data),
    { refetchInterval: d => (d?.sends.some(s => s.status === 'queued' || s.status === 'sending') ? 5000 : false) })
  const cancel = async (id: string) => {
    try { await axios.post(`/api/wa-groups/sends/${id}`, { action: 'cancel' }); toast.success(t('cancelled')); refetch() } catch (e) { toast.error(groupsError(e)) }
  }
  if (error) return <Card><LoadError description={groupsError(error)} onRetry={() => refetch()} /></Card>
  if (isLoading) return <Card><div className="flex flex-col gap-3">{[0, 1, 2].map(i => <Skeleton key={i} className="h-16 w-full rounded-xl" />)}</div></Card>
  const sends = data?.sends || []
  if (!sends.length) return (
    <EmptyState variant="card" icon={PaperAirplaneIcon} title={t('sends_empty_title')} description={t('sends_empty_desc')}
      action={canEdit && onNew ? <Button icon={PaperAirplaneIcon} onClick={onNew} className="rtl:[&_svg]:-scale-x-100">{t('send_to_groups')}</Button> : undefined} />
  )
  return (
    <Card padding="none">
      <ul className="divide-y divide-line-soft">
        {sends.map(s => {
          const live = s.status === 'queued' || s.status === 'sending'
          const paused = live && s.error === 'daily_cap'
          return (
            <li key={s.id} className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:px-6">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={TONE[s.status]} dot pulse={s.status === 'sending'} size="sm">{t(`st_${s.status}`)}</Badge>
                  <span className="text-xs text-muted">{fmtRelative(s.created_at)}</span>
                  {s.media_url && <span className="inline-flex items-center gap-1 text-xs text-muted"><PaperClipIcon className="h-3.5 w-3.5" aria-hidden="true" />{t('media')}</span>}
                </div>
                <p className="mt-1.5 line-clamp-2 whitespace-pre-line text-sm text-body" dir="auto">{s.text || '—'}</p>
                {s.status === 'failed' && s.error === 'account_suspended' && <p className="mt-1 text-xs text-danger">{t('stopped_suspended')}</p>}
                {paused ? <p className="mt-1 text-xs text-warning">{t('paused_cap')}</p>
                  : live ? <p className="mt-1 text-xs text-muted">{t('next_at', { when: fmtRelative(s.next_at) })}</p> : null}
              </div>
              <div className="flex w-full items-center gap-3 sm:w-64">
                <div className="min-w-0 flex-1">
                  <ProgressBar size="sm" value={s.sent_count + s.failed_count} max={Math.max(1, s.total)} tone={s.status === 'failed' ? 'danger' : 'gradient'}
                    aria-label={t('progress', { sent: fmtNumber(s.sent_count), total: fmtNumber(s.total) })} />
                  <p className="mt-1 text-xs text-muted">
                    {t('progress', { sent: fmtNumber(s.sent_count), total: fmtNumber(s.total) })}
                    {s.failed_count > 0 && <span className="text-danger"> · {t('failed_n', { n: fmtNumber(s.failed_count) })}</span>}
                  </p>
                </div>
                {canEdit && live && <Button size="xs" variant="ghost" onClick={() => cancel(s.id)} aria-label={t('cancel_send')}>{t('cancel')}</Button>}
              </div>
            </li>
          )
        })}
      </ul>
    </Card>
  )
}
