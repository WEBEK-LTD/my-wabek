// CRM → Journeys (#114): list, totals, start from a template.
import { useState } from 'react'
import { useRouter } from 'next/router'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  ArrowTrendingUpIcon, ChatBubbleLeftEllipsisIcon, ClockIcon, Cog6ToothIcon, FunnelIcon, MapIcon, PlusIcon, SparklesIcon, UsersIcon,
  HandRaisedIcon, ShoppingBagIcon, CakeIcon, ArrowPathRoundedSquareIcon, DocumentPlusIcon, TrashIcon, EllipsisHorizontalIcon, BeakerIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import { Badge, Button, Card, ConfirmDialog, Dropdown, EmptyState, Field, Input, Modal, PageHeader, Skeleton, StatCard, cn } from '@/components/ui'
import { GateFor, errorCode, useJourneyError } from '@/components/journeys/Gate'
import { JourneySettingsModal } from '@/components/journeys/builder/JourneySettingsModal'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/journeys/builder'
import common from '@/locales/dashboard/journeys/common'
import { Notice } from '@/components/settings/Shared'
import { ArchiveDialog } from '@/components/journeys/ArchiveDialog'

interface Row {
  id: string; name: string; description: string | null; status: 'draft' | 'active' | 'paused' | 'archived'; paused_reason?: string | null; published_version: number; trigger_type: string | null
  enrolled_total: number; converted_total: number; active_count: number; updated_at: string
  summary: { steps: number; messages: number; waits: number; branches: number }
}
const TEMPLATES = [
  { id: 'welcome', icon: HandRaisedIcon }, { id: 'lead_nurture', icon: FunnelIcon }, { id: 'post_purchase', icon: ShoppingBagIcon },
  { id: 'birthday', icon: CakeIcon }, { id: 'win_back', icon: ArrowPathRoundedSquareIcon }, { id: 'blank', icon: DocumentPlusIcon },
] as const

export default function JourneysPage() {
  const { t, fmtNumber, fmtRelative, lang } = useT(messages)
  const { t: tc } = useT(common)
  const errText = useJourneyError()
  const router = useRouter()
  const qc = useQueryClient()
  const canEdit = usePermissions().can('journeys', 'edit')
  const [createOpen, setCreateOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [tpl, setTpl] = useState<string>('welcome')
  const [name, setName] = useState('')
  const [toDelete, setToDelete] = useState<Row | null>(null)
  const q = useQuery<{ journeys: Row[]; access: { journeys: boolean; maxJourneys: number } }>('journeys', () => axios.get('/api/journeys').then(r => r.data), { retry: false })
  const create = useMutation(() => axios.post('/api/journeys', { name: name.trim() || t(`tpl_${tpl}` as 'tpl_welcome'), template: tpl === 'blank' ? undefined : tpl, lang }).then(r => r.data as { id: string }), {
    onSuccess: d => { qc.invalidateQueries('journeys'); router.push(`/dashboard/journeys/${d.id}`) },
    onError: (e: unknown) => { toast.error(errText(e)) },
  })
  const pause = useMutation((r: Row) => axios.post(`/api/journeys/${r.id}/status`, { status: 'paused' }), {
    onSuccess: () => { qc.invalidateQueries('journeys'); setToDelete(null); toast.success(t('status_done_paused')) },
    onError: (e: unknown) => { toast.error(errText(e)) },
  })
  const remove = useMutation((r: Row) => (r.enrolled_total > 0 ? axios.post(`/api/journeys/${r.id}/status`, { status: 'archived' }) : axios.delete(`/api/journeys/${r.id}`)), {
    onSuccess: () => { qc.invalidateQueries('journeys'); setToDelete(null); toast.success(t('removed')) },
    onError: (e: unknown) => { toast.error(errText(e)) },
  })

  const gated = q.isError && ['plan_feature', 'not_migrated'].includes(errorCode(q.error) || '')
  const rows = q.data?.journeys || []
  /** The plan ended: what is there can be looked at and stopped. */
  const lapsed = q.data?.access.journeys === false
  const live = rows.filter(r => r.status === 'active').length
  const enrolled = rows.reduce((s, r) => s + (r.enrolled_total || 0), 0)
  const converted = rows.reduce((s, r) => s + (r.converted_total || 0), 0)
  const inProgress = rows.reduce((s, r) => s + (r.active_count || 0), 0)
  const openNew = () => { setTpl('welcome'); setName(''); setCreateOpen(true) }

  return (
    <DashboardLayout title={t('page_title')} ownPlanGate>
      {gated ? <GateFor error={q.error} feature="journeys" /> : (
        <div className="flex flex-col gap-6">
          <PageHeader eyebrow={tc('eyebrow')} title={t('title')} description={t('description')}
            actions={<div className="flex flex-wrap gap-2">
              {!lapsed && <Button variant="secondary" icon={BeakerIcon} href="/dashboard/sandbox">{t('open_sandbox')}</Button>}
              {!lapsed && <Button variant="secondary" icon={Cog6ToothIcon} onClick={() => setSettingsOpen(true)}>{t('settings')}</Button>}
              {canEdit && !lapsed && <Button icon={PlusIcon} onClick={openNew}>{t('new_journey')}</Button>}
            </div>} />

          {lapsed ? <Notice tone="warning" title={t('lapsed_title')} action={<Button size="sm" href="/dashboard/billing">{tc('upgrade_cta')}</Button>}>{t('lapsed_desc')}</Notice>
            : rows.some(r => r.status === 'paused' && r.paused_reason === 'plan') && <Notice tone="info" title={t('plan_back_title')}>{t('plan_back_list')}</Notice>}
          {!q.isError && (
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <StatCard label={t('stat_live')} value={fmtNumber(live)} icon={MapIcon} loading={q.isLoading}
                sub={q.data && !lapsed && q.data.access.maxJourneys >= 0 ? t('stat_live_of', { n: fmtNumber(q.data.access.maxJourneys) }) : undefined} />
              <StatCard label={t('stat_in_progress')} value={fmtNumber(inProgress)} icon={ClockIcon} loading={q.isLoading} />
              <StatCard label={t('stat_enrolled')} value={fmtNumber(enrolled)} icon={UsersIcon} loading={q.isLoading} />
              <StatCard label={t('stat_converted')} value={fmtNumber(converted)} icon={ArrowTrendingUpIcon} loading={q.isLoading}
                sub={enrolled ? t('rate', { n: fmtNumber(Math.round((converted / enrolled) * 1000) / 10) }) : undefined} subTone="success" />
            </div>
          )}

          {q.isLoading ? <Card><Skeleton lines={6} /></Card> : q.isError ? <GateFor error={q.error} feature="journeys" onRetry={() => q.refetch()} /> : !rows.length ? (
            <EmptyState variant="card" icon={MapIcon} title={t('empty_title')} description={t('empty_desc')}
              action={canEdit ? <Button icon={SparklesIcon} onClick={openNew}>{t('start_from_template')}</Button> : undefined} />
          ) : (
            <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {rows.map(r => {
                const rate = r.enrolled_total ? Math.round((r.converted_total / r.enrolled_total) * 1000) / 10 : null
                return (
                  <li key={r.id}>
                    <Card padding="none" interactive className="flex h-full flex-col">
                      <button type="button" onClick={() => router.push(`/dashboard/journeys/${r.id}`)} className="flex flex-1 flex-col gap-3 p-5 text-start">
                        <div className="flex items-start gap-3">
                          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-chip text-chip-ink"><MapIcon className="h-5 w-5" aria-hidden="true" /></span>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-[15px] font-semibold text-ink" dir="auto">{r.name}</p>
                            <p className="text-xs text-muted">{r.published_version ? t('live_version', { v: r.published_version }) : t('never_published')} · {fmtRelative(r.updated_at)}</p>
                          </div>
                          <Badge size="sm" dot tone={r.status === 'active' ? 'success' : r.status === 'paused' ? 'warning' : 'neutral'}>{tc(`status_${r.status}`)}</Badge>
                        </div>
                        <div className="flex flex-wrap gap-1.5 text-2xs">
                          <span className="inline-flex items-center gap-1 rounded-full bg-surface-3 px-2 py-0.5 text-body"><ChatBubbleLeftEllipsisIcon className="h-3 w-3" aria-hidden="true" />{t('n_messages', { n: r.summary.messages })}</span>
                          <span className="inline-flex items-center gap-1 rounded-full bg-surface-3 px-2 py-0.5 text-body"><ClockIcon className="h-3 w-3" aria-hidden="true" />{t('n_waits', { n: r.summary.waits })}</span>
                          <span className="inline-flex items-center gap-1 rounded-full bg-surface-3 px-2 py-0.5 text-body"><FunnelIcon className="h-3 w-3" aria-hidden="true" />{t('n_branches', { n: r.summary.branches })}</span>
                        </div>
                        <dl className="mt-auto grid grid-cols-3 gap-2 border-t border-line-soft pt-3">
                          <div><dt className="text-2xs text-muted">{t('in_progress')}</dt><dd className="text-sm font-semibold tabular-nums text-ink">{fmtNumber(r.active_count)}</dd></div>
                          <div><dt className="text-2xs text-muted">{t('enrolled')}</dt><dd className="text-sm font-semibold tabular-nums text-ink">{fmtNumber(r.enrolled_total)}</dd></div>
                          <div><dt className="text-2xs text-muted">{t('conversion')}</dt><dd className={cn('text-sm font-semibold tabular-nums', rate ? 'text-success' : 'text-ink')}>{rate === null ? '—' : `${fmtNumber(rate)}%`}</dd></div>
                        </dl>
                      </button>
                      {canEdit && (
                        <div className="flex justify-end border-t border-line-soft px-3 py-1.5">
                          <Dropdown align="end" label={t('more')} trigger={<EllipsisHorizontalIcon className="h-5 w-5" aria-hidden="true" />} triggerClassName="h-8 w-8 justify-center text-muted hover:bg-surface-3 hover:text-ink"
                            items={[{ label: r.enrolled_total > 0 ? t('archive') : tc('delete'), icon: TrashIcon, danger: true, onClick: () => setToDelete(r) }]} />
                        </div>
                      )}
                    </Card>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      )}

      <Modal open={createOpen} onClose={() => setCreateOpen(false)} size="lg" icon={SparklesIcon} title={t('create_title')} description={t('create_desc')}
        footer={<><Button variant="secondary" onClick={() => setCreateOpen(false)}>{tc('cancel')}</Button><Button icon={PlusIcon} loading={create.isLoading} onClick={() => create.mutate()}>{tc('create')}</Button></>}>
        <div className="space-y-4">
          <ul className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label={t('template')}>
            {TEMPLATES.map(x => (
              <li key={x.id}>
                <button type="button" role="radio" aria-checked={tpl === x.id} onClick={() => setTpl(x.id)}
                  className={cn('flex h-full w-full items-start gap-3 rounded-xl border p-3 text-start transition', tpl === x.id ? 'border-brand-teal bg-chip/40 ring-2 ring-brand-teal/20' : 'border-line hover:bg-surface-2')}>
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-surface-3 text-ink"><x.icon className="h-5 w-5" aria-hidden="true" /></span>
                  <span className="min-w-0">
                    <span className="block text-[13px] font-semibold text-ink">{t(`tpl_${x.id}`)}</span>
                    <span className="mt-0.5 block text-xs leading-5 text-muted">{t(`tpl_${x.id}_desc`)}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <Field label={t('name_label')}><Input value={name} maxLength={120} dir="auto" placeholder={t(`tpl_${tpl}` as 'tpl_welcome')} onChange={e => setName(e.target.value)} /></Field>
        </div>
      </Modal>
      <JourneySettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} journeyId="" settings={{}} canEdit={canEdit} accountOnly />
      <ArchiveDialog open={!!toDelete && toDelete.enrolled_total > 0} onClose={() => setToDelete(null)} inside={toDelete?.active_count || 0} loading={remove.isLoading || pause.isLoading}
        onArchive={() => { if (toDelete) remove.mutate(toDelete) }} onPause={toDelete?.status === 'active' ? () => pause.mutate(toDelete) : undefined} />
      <ConfirmDialog open={!!toDelete && !(toDelete.enrolled_total > 0)} onClose={() => setToDelete(null)} onConfirm={() => { if (toDelete) remove.mutate(toDelete) }} loading={remove.isLoading} destructive
        title={t('delete_title')}
        description={t('delete_desc')}
        confirmLabel={tc('delete')} cancelLabel={tc('cancel')} />
    </DashboardLayout>
  )
}
