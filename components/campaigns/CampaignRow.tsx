import React from 'react'
import Link from 'next/link'
import {
  PlayIcon, PauseIcon, TrashIcon, CalendarDaysIcon, UsersIcon, CheckBadgeIcon, ClockIcon, EllipsisHorizontalIcon, ChartBarIcon,
  StopIcon, DocumentDuplicateIcon, ExclamationTriangleIcon,
} from '@heroicons/react/24/outline'
import { Button, Card, Dropdown, StatusPill } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/campaign-components'
import common from '@/locales/dashboard/common-a'
import { DeliveryBar, funnel } from './DeliveryBar'
import { campaignStatusOf, campaignTrouble, deliveredCount, isCampaignActive, pct } from './shared'
import { ForwardArrowIcon } from './icons'

export interface CampaignRowData {
  id: string
  name: string
  status: string
  total_contacts: number
  sent_count: number
  delivered_count: number
  read_count: number
  failed_count: number
  scheduled_at?: string | null
  created_at: string
  completed_at?: string | null
  template_name?: string | null
  meta?: Record<string, any> | null
  instance_id?: string | null
}

export type CampaignRowAction = 'start' | 'pause' | 'cancel' | 'duplicate'

export function CampaignRow({ c, canWrite, busy, onAction, onDelete }: {
  c: CampaignRowData
  canWrite: boolean
  busy?: boolean
  onAction: (action: CampaignRowAction) => void
  onDelete: () => void
}) {
  const { t, fmtNumber, fmtDate, fmtDateTime } = useT(messages)
  const { t: tc } = useT(common)
  const fmtNum = (n: number | null | undefined) => fmtNumber(Number(n) || 0)
  const st = campaignStatusOf(c, tc)
  const f = funnel({ total: c.total_contacts, sent: c.sent_count, delivered: deliveredCount(c), read: c.read_count, failed: c.failed_count })
  const progress = pct(f.sent + f.failed, f.total)
  // Sending, between two batches, or queued behind another campaign of the same number
  const running = isCampaignActive(c)
  const startable = ['draft', 'scheduled', 'paused'].includes(c.status) && !running && c.meta?.paused_reason !== 'audience_required'
  const stoppable = ['draft', 'scheduled', 'running', 'paused'].includes(c.status)
  const pausedText = c.status !== 'paused' ? null : c.meta?.paused_reason === 'plan_limit' ? tc('err_month_limit')
    : c.meta?.paused_reason === 'account_suspended' ? t('row_suspended') : c.meta?.paused_reason === 'budget_cap' ? tc('start_budget_cap') : null
  const trouble = campaignTrouble(c)
  const numberDeleted = startable && c.instance_id === null
  const href = `/dashboard/campaigns/${c.id}`

  return (
    <Card as="article" padding="none" interactive className="group">
      <div className="flex flex-col gap-4 p-4 sm:p-5 lg:flex-row lg:items-center">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="min-w-0 truncate text-[15px] font-semibold text-ink" dir="auto">
              <Link href={href} className="text-ink hover:text-link focus-visible:text-link">{c.name}</Link>
            </h3>
            <StatusPill status={c.status} tone={st.tone} pulse={c.status === 'running'}>
              {st.label}{running && f.total > 0 ? ` · ${progress}%` : ''}
            </StatusPill>
          </div>
          <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
            <span className="flex items-center gap-1 tabular"><UsersIcon className="h-3.5 w-3.5" aria-hidden="true" />{t('row_recipients', { n: fmtNum(c.total_contacts) })}</span>
            {c.status === 'scheduled' && c.scheduled_at ? (
              <span className="flex items-center gap-1 text-warning"><CalendarDaysIcon className="h-3.5 w-3.5" aria-hidden="true" />{fmtDateTime(c.scheduled_at)}</span>
            ) : (
              <span className="flex items-center gap-1"><ClockIcon className="h-3.5 w-3.5" aria-hidden="true" />{fmtDate(c.completed_at || c.created_at)}</span>
            )}
            {pausedText && (
              <span className="flex items-center gap-1 text-danger"><ExclamationTriangleIcon className="h-3.5 w-3.5" aria-hidden="true" />{pausedText}</span>
            )}
            {numberDeleted && (
              <span className="flex items-center gap-1 text-danger"><ExclamationTriangleIcon className="h-3.5 w-3.5" aria-hidden="true" />{t('row_number_deleted')}</span>
            )}
            {trouble && !numberDeleted && (
              <span className="flex items-center gap-1 text-warning"><ExclamationTriangleIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />{t(trouble)}</span>
            )}
            {c.template_name && (
              <span className="flex min-w-0 items-center gap-1"><CheckBadgeIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /><span dir="ltr" className="truncate font-mono">{c.template_name}</span></span>
            )}
          </div>
        </div>

        <div className="w-full lg:w-[320px]">
          {f.total > 0 || f.sent > 0 ? (
            <>
              <div className="mb-1.5 flex items-center justify-between text-xs">
                <span className="text-muted">{t('row_delivered')} <span className="font-semibold text-ink tabular">{pct(f.delivered, f.sent)}%</span> · {t('row_read')} <span className="font-semibold text-ink tabular">{pct(f.read, f.sent)}%</span></span>
                <span className="text-muted tabular">{fmtNum(f.sent + f.failed)} / {fmtNum(f.total)}</span>
              </div>
              <DeliveryBar counts={{ total: c.total_contacts, sent: c.sent_count, delivered: deliveredCount(c), read: c.read_count, failed: c.failed_count }} />
              {f.failed > 0 && <p className="mt-1 text-[11.5px] text-danger tabular">{t('row_failed', { n: fmtNum(f.failed) })}</p>}
            </>
          ) : (
            <p className="text-xs text-muted">{t('row_not_started')}</p>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {canWrite && startable && !numberDeleted && (
            <Button size="sm" icon={PlayIcon} loading={busy} onClick={() => onAction('start')}>
              {c.status === 'paused' ? t('row_resume') : c.status === 'scheduled' ? t('row_start_now') : t('row_start')}
            </Button>
          )}
          {canWrite && running && (
            <Button size="sm" variant="secondary" icon={PauseIcon} loading={busy} onClick={() => onAction('pause')}>{t('row_pause')}</Button>
          )}
          <Button size="sm" variant="ghost" href={href} iconEnd={ForwardArrowIcon}>{t('row_details')}</Button>
          {canWrite && (
            <Dropdown
              label={t('row_options')}
              align="end"
              trigger={<span className="flex h-8 w-8 items-center justify-center rounded-btn text-muted transition hover:bg-surface-3 hover:text-ink"><EllipsisHorizontalIcon className="h-5 w-5" aria-hidden="true" /></span>}
              items={[
                { label: t('row_view_report'), icon: ChartBarIcon, href },
                { label: t('row_duplicate'), icon: DocumentDuplicateIcon, onClick: () => onAction('duplicate') },
                ...(stoppable ? [{ label: t('row_stop'), icon: StopIcon, danger: true, divider: true, onClick: () => onAction('cancel') }] : []),
                ...(c.status !== 'running' ? [{ label: t('row_delete'), icon: TrashIcon, danger: true, divider: !stoppable, onClick: onDelete }] : []),
              ]}
            />
          )}
        </div>
      </div>
    </Card>
  )
}
