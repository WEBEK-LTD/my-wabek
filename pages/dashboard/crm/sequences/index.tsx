import React from 'react'
import Link from 'next/link'
import { useQuery } from 'react-query'
import axios from 'axios'
import { QueueListIcon, PlusIcon, ChatBubbleLeftIcon, DocumentTextIcon, PhotoIcon, CheckCircleIcon, LockClosedIcon, ChevronRightIcon } from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { Badge, Button, Card, EmptyState, PageHeader, Skeleton, cn } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { Notice } from '@/components/settings/Shared'
import { useT } from '@/lib/i18n-local'
import dict from '@/locales/dashboard/crm-automation/sequences'
import { autoErrorText, autoRetry, fmtDelay, PlanLocked, useAutoCanEdit, useAutomationMeta, useAutoT } from '@/components/crm-automation/shared'

interface SeqRow {
  id: string; name: string; description: string | null; is_active: boolean; step_count: number; total_minutes: number
  kinds: string[]; counts: Record<string, number>; updated_at: string
}
const KIND_ICON: Record<string, React.ElementType> = { text: ChatBubbleLeftIcon, template: DocumentTextIcon, media: PhotoIcon, task: CheckCircleIcon }

export default function SequencesPage() {
  const { t, fmtNumber } = useT(dict)
  const { t: tc } = useAutoT()
  const meta = useAutomationMeta()
  const canEdit = useAutoCanEdit(meta.data)
  const q = useQuery<{ sequences: SeqRow[]; limit: number }>(['crm-automation', 'sequences'], () => axios.get('/api/crm/automation/sequences').then(r => r.data), { retry: autoRetry })
  const list = q.data?.sequences || []
  const plan = meta.data?.plan
  const locked = !!plan && !plan.allow_sequences
  const limit = q.data?.limit ?? plan?.max_sequences ?? 0
  const atLimit = limit >= 0 && list.length >= limit

  return (
    <DashboardLayout>
      <div className="space-y-6">
        <PageHeader eyebrow={tc('eyebrow')} title={t('title')} description={t('desc')}
          actions={canEdit && !locked ? <Button icon={PlusIcon} href="/dashboard/crm/sequences/new" disabled={atLimit}>{t('new_sequence')}</Button> : undefined} />
        {!canEdit && <Notice tone="info" icon={LockClosedIcon}>{tc('view_only')}</Notice>}
        {meta.data && !locked && list.length > 0 && (
          <p className="text-sm text-muted tabular">{limit < 0 ? t('usage_unlimited', { n: fmtNumber(list.length) }) : t('usage', { n: fmtNumber(list.length), max: fmtNumber(limit) })}</p>
        )}
        {q.isLoading || meta.isLoading ? (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3" aria-busy="true" aria-label={tc('loading')}>
            {[0, 1, 2].map(i => <Card key={i} className="space-y-3"><Skeleton className="h-5 w-1/2" /><Skeleton className="h-4 w-2/3" /><Skeleton className="h-8 w-full" /></Card>)}
          </div>
        ) : q.isError || meta.isError ? (
          <Card><LoadError title={t('load_failed')} description={autoErrorText(q.error || meta.error, tc)} onRetry={() => { q.refetch(); meta.refetch() }} /></Card>
        ) : locked && !list.length ? (
          <PlanLocked plan="pro" />
        ) : !list.length ? (
          <EmptyState variant="card" icon={QueueListIcon} title={t('empty_title')} description={t('empty_desc')}
            action={canEdit ? <Button icon={PlusIcon} href="/dashboard/crm/sequences/new">{t('new_sequence')}</Button> : undefined} />
        ) : (
          <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {list.map(s => (
              <li key={s.id}>
                <Link href={`/dashboard/crm/sequences/${s.id}`}
                  className="group flex h-full flex-col gap-4 rounded-card border border-line bg-surface p-5 shadow-card transition hover:border-brand-teal focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-teal">
                  <div className="flex items-start gap-3">
                    <span className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-xl', s.is_active ? 'bg-chip text-chip-ink' : 'bg-surface-3 text-muted')}><QueueListIcon className="h-5 w-5" aria-hidden="true" /></span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[15px] font-semibold text-ink" dir="auto">{s.name}</p>
                      <p className="mt-0.5 text-[13px] text-muted">
                        {s.step_count === 1 ? t('one_step') : t('steps_n', { n: fmtNumber(s.step_count) })}
                        {s.total_minutes > 0 && <> · {t('over', { delay: fmtDelay(s.total_minutes, tc) })}</>}
                      </p>
                    </div>
                    <Badge size="sm" tone={s.is_active ? 'success' : 'neutral'} dot>{s.is_active ? tc('active') : tc('paused')}</Badge>
                  </div>
                  {s.description && <p className="line-clamp-2 text-sm text-body" dir="auto">{s.description}</p>}
                  <div className="mt-auto flex items-center gap-3 border-t border-line-soft pt-3">
                    <span className="flex -space-x-1 rtl:space-x-reverse" aria-hidden="true">
                      {s.kinds.map(k => { const I = KIND_ICON[k] || ChatBubbleLeftIcon; return <span key={k} className="flex h-6 w-6 items-center justify-center rounded-full border border-surface bg-surface-3 text-muted"><I className="h-3.5 w-3.5" /></span> })}
                    </span>
                    <span className="flex flex-1 flex-wrap gap-x-3 gap-y-1 text-xs text-muted tabular">
                      <span className="font-medium text-ink">{t('n_active', { n: fmtNumber(s.counts.active || 0) })}</span>
                      <span>{t('n_completed', { n: fmtNumber(s.counts.completed || 0) })}</span>
                      <span>{t('n_stopped', { n: fmtNumber(s.counts.stopped || 0) })}</span>
                    </span>
                    <ChevronRightIcon className="h-4 w-4 text-muted transition group-hover:text-ink rtl:rotate-180" aria-hidden="true" />
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </DashboardLayout>
  )
}
