// AI phone bot → Numbers: connected numbers, their state and setup.
import { useState } from 'react'
import { useMutation, useQueryClient, type UseQueryResult } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { CheckBadgeIcon, ExclamationTriangleIcon, LinkIcon, PencilSquareIcon, PhoneIcon, PlusIcon, TrashIcon } from '@heroicons/react/24/outline'
import { Badge, Button, Card, ConfirmDialog, EmptyState, Skeleton, Switch } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/voice-video/voice'
import common from '@/locales/dashboard/voice-video/common'
import { OVERVIEW_KEY, useVvErrorText, type VvOverview } from '../shared'
import type { VoiceNumber } from './NumberEditor'

type M = typeof messages.en

export function NumbersTab({ o, q, canEdit, onNew, onEdit }: {
  o: VvOverview; q: UseQueryResult<{ numbers: VoiceNumber[]; limit: number }>; canEdit: boolean; onNew: () => void; onEdit: (n: VoiceNumber) => void
}) {
  const { t, fmtNumber } = useT(messages)
  const { t: tc } = useT(common)
  const qc = useQueryClient()
  const [del, setDel] = useState<VoiceNumber | null>(null)
  const err = useVvErrorText(code => (code === 'number_not_in_account' || code === 'provider_error' ? t(`err_${code}` as keyof M) : null))
  const refresh = () => { qc.invalidateQueries('voice-numbers'); qc.invalidateQueries(OVERVIEW_KEY) }
  const toggle = useMutation((n: VoiceNumber) => axios.put(`/api/voice/numbers/${n.id}`, { is_active: !n.is_active }), {
    onSuccess: refresh,
    onError: (e: unknown) => {
      const d = (e as { response?: { data?: { code?: string; missing?: string } } })?.response?.data
      toast.error(d?.code === 'setup_incomplete' && d.missing ? t(`miss_${d.missing}` as keyof M) : err(e))
    },
  })
  const connect = useMutation((n: VoiceNumber) => axios.post(`/api/voice/numbers/${n.id}/connect`), {
    onSuccess: () => { toast.success(t('connect_auto_done')); refresh() },
    onError: (e: unknown) => { toast.error(err(e)) },
  })
  const remove = useMutation((n: VoiceNumber) => axios.delete(`/api/voice/numbers/${n.id}`), {
    onSuccess: () => { toast.success(t('deleted')); setDel(null); refresh() },
    onError: (e: unknown) => { toast.error(err(e)) },
  })

  if (q.isLoading) return <Card><Skeleton lines={5} /></Card>
  if (q.isError) return <Card><LoadError onRetry={() => q.refetch()} /></Card>
  const list = q.data?.numbers || []
  const limit = q.data?.limit ?? o.access.maxNumbers
  const full = limit >= 0 && list.length >= limit

  if (!list.length) {
    return <EmptyState variant="card" icon={PhoneIcon} title={t('numbers_empty_title')} description={t('numbers_empty_desc')}
      action={canEdit ? <Button icon={PlusIcon} onClick={onNew}>{t('add_number')}</Button> : undefined} />
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-muted">{t('numbers_limit', { used: fmtNumber(list.length), max: limit < 0 ? tc('unlimited') : fmtNumber(limit) })}</p>
        {canEdit && <Button size="sm" variant="secondary" icon={PlusIcon} disabled={full} onClick={onNew}>{t('add_number')}</Button>}
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        {list.map(n => {
          const configured = n.provider === 'vonage' || !!n.webhook_configured_at
          return (
            <Card key={n.id} className="flex flex-col gap-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-start gap-3">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-chip text-brand-ink"><PhoneIcon className="h-5 w-5" aria-hidden="true" /></span>
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-ink" dir="ltr">{n.phone_number}</p>
                    <p className="truncate text-sm text-muted" dir="auto">{n.label || n.business_name || '—'}</p>
                  </div>
                </div>
                {canEdit
                  ? <Switch size="sm" checked={n.is_active} onChange={() => toggle.mutate(n)} aria-label={t('f_active')} disabled={toggle.isLoading} />
                  : <Badge tone={n.is_active ? 'success' : 'neutral'} dot>{n.is_active ? t('n_active') : t('n_inactive')}</Badge>}
              </div>
              <div className="flex flex-wrap gap-1.5">
                <Badge size="sm" tone="neutral">{n.provider === 'twilio' ? 'Twilio' : 'Vonage'}</Badge>
                <Badge size="sm" tone={n.mode === 'stream' ? 'violet' : 'neutral'}>{t(n.mode === 'stream' ? 'mode_stream' : 'mode_gather')}</Badge>
                <Badge size="sm" tone="brand">{t(`lang_${n.language.replace('-', '_')}` as keyof M)}</Badge>
                <Badge size="sm" tone={n.is_active ? 'success' : 'neutral'} dot>{n.is_active ? t('n_active') : t('n_inactive')}</Badge>
              </div>
              <div className="flex flex-col gap-1 text-sm">
                <span className="text-muted">{t('n_month', { calls: fmtNumber(n.month?.calls ?? 0), minutes: fmtNumber(n.month?.minutes ?? 0) })}</span>
                <span className={configured ? 'flex items-center gap-1.5 text-success' : 'flex items-center gap-1.5 text-warning'}>
                  {configured ? <CheckBadgeIcon className="h-4 w-4" aria-hidden="true" /> : <ExclamationTriangleIcon className="h-4 w-4" aria-hidden="true" />}
                  {configured ? t('webhook_ready') : t('webhook_needed')}
                </span>
              </div>
              {canEdit && (
                <div className="mt-auto flex flex-wrap gap-2 border-t border-line-soft pt-3">
                  <Button size="sm" variant="secondary" icon={PencilSquareIcon} onClick={() => onEdit(n)}>{tc('edit')}</Button>
                  {n.provider === 'twilio' && <Button size="sm" variant="ghost" icon={LinkIcon} loading={connect.isLoading && connect.variables?.id === n.id} onClick={() => connect.mutate(n)}>{t('connect_auto')}</Button>}
                  <Button size="sm" variant="ghost" icon={TrashIcon} onClick={() => setDel(n)} aria-label={tc('delete')}>{tc('delete')}</Button>
                </div>
              )}
            </Card>
          )
        })}
      </div>
      <ConfirmDialog open={!!del} onClose={() => setDel(null)} onConfirm={() => { if (del) remove.mutate(del) }} loading={remove.isLoading} destructive
        title={t('delete_number_title')} description={del ? t('delete_number_desc', { phone: del.phone_number }) : ''} confirmLabel={tc('delete')} />
    </div>
  )
}
