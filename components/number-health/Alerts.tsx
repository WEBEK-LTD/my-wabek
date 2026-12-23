import { useEffect, useState } from 'react'
import { useMutation, useQuery } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { BellAlertIcon, BellSlashIcon, CheckIcon, ExclamationTriangleIcon, InformationCircleIcon, ShieldExclamationIcon } from '@heroicons/react/24/outline'
import { Badge, Button, Card, EmptyState, Field, Modal, NumberInput, Switch, cn } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/number-health/health'
import alertMessages from '@/locales/dashboard/number-health/alerts'
import common from '@/locales/dashboard/number-health/common'

export interface AlertRow { id: string; instance_id: string | null; kind: string; severity: 'info' | 'warning' | 'critical'; details: { vars?: Record<string, string | number> }; channels: string[]; created_at: string; read_at: string | null }

const ICON = { info: InformationCircleIcon, warning: ExclamationTriangleIcon, critical: ShieldExclamationIcon }
const TONE = { info: 'bg-chip text-brand-ink', warning: 'bg-warning-bg text-warning', critical: 'bg-danger-bg text-danger' }

export function AlertList({ alerts, onChanged }: { alerts: AlertRow[]; onChanged: () => void }) {
  const { t, fmtDateTime } = useT(messages)
  const { t: ta } = useT(alertMessages)
  const unread = alerts.filter(a => !a.read_at).length
  const markAll = useMutation(() => axios.post('/api/number-health/alerts', { read: 'all' }), { onSuccess: onChanged })
  if (!alerts.length) return <EmptyState variant="card" icon={BellSlashIcon} title={t('al_empty_title')} description={t('al_empty_desc')} />
  return (
    <Card padding="none">
      {unread > 0 && (
        <div className="flex justify-end border-b border-line-soft px-4 py-2.5">
          <Button size="sm" variant="ghost" icon={CheckIcon} loading={markAll.isLoading} onClick={() => markAll.mutate()}>{t('al_mark_all')}</Button>
        </div>
      )}
      <ul className="divide-y divide-line-soft">
        {alerts.map(a => {
          const Icon = ICON[a.severity] || InformationCircleIcon
          const vars = a.details?.vars || {}
          const known = (`${a.kind}_title`) in alertMessages.en
          return (
            <li key={a.id} className={cn('flex items-start gap-3 px-4 py-4 sm:px-5', !a.read_at && 'bg-surface-2/60')}>
              <span className={cn('flex h-9 w-9 shrink-0 items-center justify-center rounded-xl', TONE[a.severity] || TONE.info)}><Icon className="h-5 w-5" aria-hidden="true" /></span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-medium text-ink">{known ? ta(`${a.kind}_title` as never, vars) : a.kind}</p>
                  {!a.read_at && <Badge tone="brand" size="sm">{t('al_unread')}</Badge>}
                </div>
                {known && <p className="mt-0.5 text-sm text-body">{ta(`${a.kind}_body` as never, vars)}</p>}
                <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
                  <time dateTime={a.created_at}>{fmtDateTime(a.created_at)}</time>
                  {a.channels.length > 0 && <span aria-hidden="true">·</span>}
                  {a.channels.length > 0 && <span>{t('al_channels')}: {a.channels.map(c => t(`ch_${c}` as never)).join(', ')}</span>}
                </p>
              </div>
            </li>
          )
        })}
      </ul>
    </Card>
  )
}

interface AlertSettings { alert_in_app: boolean; alert_email: boolean; alert_push: boolean; limit_alert_pct: number; web_score_alert: number }

export function AlertSettingsModal({ open, onClose, canEdit }: { open: boolean; onClose: () => void; canEdit: boolean }) {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const { data, isError, isFetchedAfterMount, refetch } = useQuery<{ settings: AlertSettings }>('nh-settings', () => axios.get('/api/number-health/settings').then(r => r.data), { enabled: open, refetchOnMount: 'always' })
  const [s, setS] = useState<AlertSettings | null>(null)
  // Filled once: a later refresh must not undo what was changed here.
  useEffect(() => { if (data?.settings && isFetchedAfterMount) setS(cur => cur ?? data.settings) }, [data, isFetchedAfterMount])
  const save = useMutation(() => axios.put('/api/number-health/settings', {
    alert_in_app: s!.alert_in_app, alert_email: s!.alert_email, alert_push: s!.alert_push,
    limit_alert_pct: s!.limit_alert_pct, web_score_alert: s!.web_score_alert,
  }), { onSuccess: () => { toast.success(tc('saved')); refetch(); onClose() }, onError: () => { toast.error(tc('save_failed')) } })
  return (
    <Modal open={open} onClose={onClose} title={t('alert_settings')} description={t('al_settings_desc')} icon={BellAlertIcon}
      footer={canEdit ? <><Button variant="secondary" onClick={onClose}>{tc('cancel')}</Button><Button loading={save.isLoading} disabled={!s} onClick={() => save.mutate()}>{tc('save')}</Button></> : <Button variant="secondary" onClick={onClose}>{tc('close')}</Button>}>
      {!s && isError ? <LoadError size="sm" onRetry={() => refetch()} /> : !s ? <div className="h-48 animate-pulse rounded-card bg-surface-2" /> : (
        <div className="flex flex-col gap-5">
          <div className="flex flex-col gap-4">
            <Switch checked={s.alert_in_app} disabled={!canEdit} onChange={v => setS({ ...s, alert_in_app: v })} label={t('al_in_app')} description={t('al_in_app_desc')} />
            <Switch checked={s.alert_email} disabled={!canEdit} onChange={v => setS({ ...s, alert_email: v })} label={t('al_email')} description={t('al_email_desc')} />
            <Switch checked={s.alert_push} disabled={!canEdit} onChange={v => setS({ ...s, alert_push: v })} label={t('al_push')} description={t('al_push_desc')} />
          </div>
          <div className="grid gap-4 border-t border-line-soft pt-5 sm:grid-cols-2">
            <Field label={t('al_limit_pct')}><NumberInput min={50} max={100} disabled={!canEdit} endAdornment="%" value={s.limit_alert_pct} onChange={v => setS({ ...s, limit_alert_pct: Math.round(v) })} /></Field>
            <Field label={t('al_web_score')}><NumberInput min={0} max={100} disabled={!canEdit} endAdornment="/100" value={s.web_score_alert} onChange={v => setS({ ...s, web_score_alert: Math.round(v) })} /></Field>
          </div>
        </div>
      )}
    </Modal>
  )
}
