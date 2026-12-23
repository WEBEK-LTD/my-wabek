// Governance → Backups & retention (#102): account backups, recycle bin, retention policies.
import { useState } from 'react'
import { useRouter } from 'next/router'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  ArchiveBoxIcon, ArrowDownTrayIcon, ArrowUturnLeftIcon, BriefcaseIcon, CircleStackIcon, ClockIcon, CheckCircleIcon,
  ClipboardDocumentListIcon, ChatBubbleLeftRightIcon, DocumentIcon, LifebuoyIcon, TrashIcon, UserIcon, ExclamationTriangleIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { Badge, Button, Card, ConfirmDialog, EmptyState, Field, Input, Modal, PageHeader, Select, Skeleton, Tabs } from '@/components/ui'
import { CrmErrorState } from '@/components/crm-support/StateViews'
import { fmtBytes, Pager, useGovError, SectionHead } from '@/components/governance/shared'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/governance/backups'
import common from '@/locales/dashboard/governance/common'

type Tab = 'backups' | 'bin' | 'retention'
interface Backup { id: string; status: 'ready' | 'running' | 'failed'; trigger: 'manual' | 'scheduled'; format: 'json' | 'csv'; size_bytes: number | null; counts: Record<string, unknown> | null; created_at: string }
interface Schedule { backup_schedule: 'off' | 'daily' | 'weekly'; backup_keep: number; backup_next_at: string | null; recycle_bin_days: number }

// Tables of a backup → what the person knows them as (`part_*`).
const PARTS: Record<string, string> = {
  contacts: 'contacts', crm_pipelines: 'pipelines', crm_stages: 'pipelines', crm_deals: 'deals',
  crm_deal_activities: 'deals', crm_tasks: 'tasks', crm_notes: 'notes', crm_field_definitions: 'fields',
  crm_lifecycle_history: 'history', helpdesk_categories: 'tickets', helpdesk_tickets: 'tickets', helpdesk_ticket_events: 'tickets',
  commerce_products: 'products', commerce_orders: 'orders', commerce_order_items: 'orders', appointment_services: 'appointments',
  appointments: 'appointments', quick_replies: 'replies', consent_records: 'consent', messages: 'messages',
}

export default function BackupsPage() {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const router = useRouter()
  const tab: Tab = router.query.tab === 'bin' || router.query.tab === 'retention' ? router.query.tab : 'backups'
  const setTab = (id: string) => router.replace({ query: { ...router.query, tab: id } }, undefined, { shallow: true })
  return (
    <DashboardLayout title={t('page_title')}>
      <div className="flex flex-col gap-6">
        <PageHeader eyebrow={tc('eyebrow')} title={t('title')} description={t('description')}>
          <Tabs idPrefix="backups" value={tab} onChange={setTab} aria-label={t('title')}
            tabs={[
              { id: 'backups', label: t('tab_backups'), icon: CircleStackIcon },
              { id: 'bin', label: t('tab_bin'), icon: TrashIcon },
              { id: 'retention', label: t('tab_retention'), icon: ClockIcon },
            ]} />
        </PageHeader>
        {tab === 'backups' && <BackupsTab />}
        {tab === 'bin' && <BinTab />}
        {tab === 'retention' && <RetentionTab />}
      </div>
    </DashboardLayout>
  )
}

function BackupsTab() {
  const { t, fmtNumber, fmtDateTime, fmtRelative } = useT(messages)
  const { t: tc } = useT(common)
  const govError = useGovError()
  const qc = useQueryClient()
  const q = useQuery<{ backups: Backup[]; schedule: Schedule }>('gov-backups', () => axios.get('/api/governance/backups').then(r => r.data), { retry: false })
  const [format, setFormat] = useState<'json' | 'csv'>('json')
  const [deleting, setDeleting] = useState<Backup | null>(null)
  const refresh = () => qc.invalidateQueries('gov-backups')
  const run = useMutation(() => axios.post('/api/governance/backups', { format }), {
    onSuccess: () => { toast.success(t('backup_done')); refresh() },
    onError: (e: unknown) => { toast.error((e as { response?: { status?: number } })?.response?.status === 500 ? t('backup_failed') : govError(e)); refresh() },
  })
  const sched = useMutation((b: Partial<Schedule>) => axios.put('/api/governance/backups', b), {
    onSuccess: () => { toast.success(t('schedule_saved')); refresh() },
    onError: (e: unknown) => void toast.error(govError(e)),
  })
  const download = useMutation((id: string) => axios.get(`/api/governance/backups/${id}`).then(r => r.data as { url: string }), {
    onSuccess: r => { window.location.href = r.url },
    onError: (e: unknown) => void toast.error(govError(e)),
  })
  const del = useMutation((id: string) => axios.delete(`/api/governance/backups/${id}`), {
    onSuccess: () => { setDeleting(null); refresh() },
    onError: (e: unknown) => void toast.error(govError(e)),
  })
  if (q.isError) return <Card><CrmErrorState error={q.error} onRetry={() => q.refetch()} /></Card>
  if (q.isLoading || !q.data) return <Card><Skeleton lines={8} /></Card>
  const s = q.data.schedule
  const missingParts = (b: Backup) => Array.isArray(b.counts?._partial) ? Array.from(new Set((b.counts!._partial as string[]).map(x => (PARTS[x] ? t(`part_${PARTS[x]}` as 'part_messages') : x)))) : []
  const total = (c: Record<string, unknown> | null) => Object.entries(c || {}).filter(([k]) => !k.startsWith('_')).reduce((n, [, v]) => n + (Number(v) || 0), 0)
  return (
    <>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <SectionHead title={t('backup_now')} icon={ArchiveBoxIcon} />
          <div className="mt-4 flex flex-col gap-4 sm:flex-row sm:items-end">
            <Field label={t('format')} className="flex-1">
              <Select value={format} onChange={e => setFormat(e.target.value as 'json' | 'csv')} options={[{ value: 'json', label: t('format_json') }, { value: 'csv', label: t('format_csv') }]} />
            </Field>
            <Button icon={ArchiveBoxIcon} loading={run.isLoading} onClick={() => run.mutate()}>{run.isLoading ? t('backing_up') : t('backup_now')}</Button>
          </div>
        </Card>
        <Card>
          <SectionHead title={t('schedule_title')} icon={ClockIcon} />
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <Field label={t('schedule')}>
              <Select value={s.backup_schedule} disabled={sched.isLoading} onChange={e => sched.mutate({ backup_schedule: e.target.value as Schedule['backup_schedule'] })}
                options={[{ value: 'off', label: t('sch_off') }, { value: 'daily', label: t('sch_daily') }, { value: 'weekly', label: t('sch_weekly') }]} />
            </Field>
            <Field label={t('keep')}>
              <Select value={String(s.backup_keep)} disabled={sched.isLoading} onChange={e => sched.mutate({ backup_keep: Number(e.target.value) })}
                options={[1, 2, 4, 7, 14, 30].map(n => ({ value: String(n), label: t('keep_n', { n: fmtNumber(n) }) }))} />
            </Field>
          </div>
          <p className="mt-3 text-xs text-muted">{s.backup_schedule !== 'off' && s.backup_next_at ? `${t('next_run', { when: fmtRelative(s.backup_next_at) })} · ` : ''}{t('schedule_hint')}</p>
        </Card>
      </div>
      <Card padding="none">
        <SectionHead className="px-5 pt-5 sm:px-6" title={t('list_title')} icon={CircleStackIcon} />
        {q.data.backups.length === 0 ? (
          <EmptyState size="sm" icon={ArchiveBoxIcon} title={t('empty_title')} description={t('empty_desc')} />
        ) : (
          <ul className="mt-4 divide-y divide-line-soft border-t border-line-soft">
            {q.data.backups.map(b => (
              <li key={b.id} className="flex flex-col gap-3 px-5 py-3.5 sm:flex-row sm:items-center sm:px-6">
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-ink">
                    {fmtDateTime(b.created_at)}
                    <Badge size="sm" dot tone={b.status === 'ready' ? 'success' : b.status === 'failed' ? 'danger' : 'warning'}>{t(`st_${b.status}`)}</Badge>
                    <Badge size="sm">{t(`trig_${b.trigger}`)}</Badge>
                    <Badge size="sm">{b.format.toUpperCase()}</Badge>
                    {missingParts(b).length > 0 && <Badge size="sm" tone="warning" icon={ExclamationTriangleIcon}>{t('partial')}</Badge>}
                  </p>
                  <p className={b.status === 'ready' ? 'mt-0.5 text-xs text-muted' : 'hidden'}>{fmtBytes(b.size_bytes, fmtNumber)} · {t('records', { n: fmtNumber(total(b.counts)) })}</p>
                  {missingParts(b).length > 0 && <p className="mt-0.5 text-xs text-warning">{t('partial_what', { what: missingParts(b).join(t('list_sep')) })}</p>}
                  {b.status === 'failed' && <p className="mt-0.5 text-xs text-danger">{t('failed_what')}</p>}
                </div>
                <div className="flex gap-2">
                  {b.status === 'failed' && <Button size="sm" variant="secondary" loading={run.isLoading} onClick={() => run.mutate()}>{t('start_again')}</Button>}
                  {b.status === 'ready' && <Button size="sm" variant="secondary" icon={ArrowDownTrayIcon} loading={download.isLoading && download.variables === b.id} onClick={() => download.mutate(b.id)}>{t('download')}</Button>}
                  <Button size="sm" variant="ghost" icon={TrashIcon} aria-label={tc('delete')} onClick={() => setDeleting(b)} />
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <ConfirmDialog open={!!deleting} onClose={() => setDeleting(null)} onConfirm={() => { if (deleting) del.mutate(deleting.id) }}
        title={t('delete_backup_title')} description={t('delete_backup_desc')} confirmLabel={tc('delete')} cancelLabel={tc('cancel')} destructive loading={del.isLoading} />
    </>
  )
}

interface BinItem { id: string; entity_type: 'deal' | 'contact' | 'task' | 'ticket'; label: string | null; deleted_by: string | null; deleted_at: string; expires_at: string }
const BIN_ICONS = { deal: BriefcaseIcon, contact: UserIcon, task: ClipboardDocumentListIcon, ticket: LifebuoyIcon }

function BinTab() {
  const { t, fmtNumber, fmtDateTime, fmtRelative } = useT(messages)
  const { t: tc } = useT(common)
  const govError = useGovError()
  const qc = useQueryClient()
  const [type, setType] = useState('')
  const [page, setPage] = useState(1)
  const [purging, setPurging] = useState<BinItem | null>(null)
  const q = useQuery<{ items: BinItem[]; total: number; page: number; limit: number; people: { id: string; name: string }[] }>(['gov-bin', type, page],
    () => axios.get('/api/governance/recycle-bin', { params: { ...(type ? { type } : {}), page } }).then(r => r.data), { retry: false, keepPreviousData: true })
  const sched = useQuery<{ schedule: Schedule }>('gov-backups', () => axios.get('/api/governance/backups').then(r => r.data), { retry: false })
  const days = sched.data?.schedule.recycle_bin_days ?? 30
  const restore = useMutation((id: string) => axios.post<{ moved_to?: { pipeline: string; stage: string } | null; complete?: boolean }>(`/api/governance/recycle-bin/${id}`), {
    onSuccess: ({ data: { moved_to: m, complete } }) => {
      const text = [m ? t('restored_moved', { pipeline: m.pipeline, stage: m.stage }) : t('restored'), complete === false && t('restored_without')].filter(Boolean).join(' ')
      toast.success(text, m || complete === false ? { duration: 9000 } : undefined); qc.invalidateQueries('gov-bin')
    },
    onError: (e: unknown) => void toast.error(govError(e)),
  })
  const purge = useMutation((id: string) => axios.delete(`/api/governance/recycle-bin/${id}`), {
    onSuccess: () => { setPurging(null); qc.invalidateQueries('gov-bin') },
    onError: (e: unknown) => void toast.error(govError(e)),
  })
  const setDays = useMutation((n: number) => axios.put('/api/governance/backups', { recycle_bin_days: n }), {
    onSuccess: () => qc.invalidateQueries('gov-backups'),
    onError: (e: unknown) => void toast.error(govError(e)),
  })
  if (q.isError) return <Card><CrmErrorState error={q.error} onRetry={() => q.refetch()} /></Card>
  const people = new Map((q.data?.people || []).map(p => [p.id, p.name]))
  return (
    <Card padding="none">
      <div className="flex flex-col gap-4 px-5 py-5 sm:px-6 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h2 className="text-base font-semibold text-ink">{t('bin_title')}</h2>
          <p className="mt-1 text-sm text-muted">{t('bin_desc', { n: fmtNumber(days) })} {t('bin_what')}</p>
        </div>
        <Field label={t('bin_days')} className="w-full lg:w-48">
          <Select size="sm" value={String(days)} disabled={setDays.isLoading || !sched.data} onChange={e => setDays.mutate(Number(e.target.value))}
            options={[7, 14, 30, 60, 90].map(n => ({ value: String(n), label: t('bin_days_n', { n: fmtNumber(n) }) }))} />
        </Field>
      </div>
      <div className="-mx-1 overflow-x-auto px-6 pb-4">
        <Tabs variant="segmented" size="sm" idPrefix="bin-type" value={type || 'all'} onChange={id => { setType(id === 'all' ? '' : id); setPage(1) }} aria-label={t('bin_title')}
          tabs={[{ id: 'all', label: t('filter_all') }, ...(['deal', 'contact', 'task', 'ticket'] as const).map(k => ({ id: k, label: t(`type_${k}`) }))]} />
      </div>
      {q.isLoading ? <div className="border-t border-line-soft p-6"><Skeleton lines={5} /></div>
        : !q.data?.items.length ? <EmptyState size="sm" icon={TrashIcon} title={t('bin_empty_title')} description={t('bin_empty_desc')} />
        : (<>
          <ul className="divide-y divide-line-soft border-t border-line-soft">
            {q.data.items.map(it => {
              const Icon = BIN_ICONS[it.entity_type] || DocumentIcon
              return (
                <li key={it.id} className="flex flex-col gap-3 px-5 py-3.5 sm:flex-row sm:items-center sm:px-6">
                  <div className="flex min-w-0 flex-1 items-start gap-3">
                    <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-chip text-brand-ink"><Icon className="h-4 w-4" aria-hidden="true" /></span>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-ink"><bdi>{it.label || tc(`entity_${it.entity_type}`)}</bdi></p>
                      <p className="text-xs text-muted">
                        {tc(`entity_${it.entity_type}`)} · {t('deleted_by', { who: (it.deleted_by && people.get(it.deleted_by)) || tc('unknown_person') })} · <span title={fmtDateTime(it.deleted_at)}>{fmtRelative(it.deleted_at)}</span>
                      </p>
                      <p className="text-xs text-muted">{t('expires', { when: fmtRelative(it.expires_at) })}</p>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <Button size="sm" variant="secondary" icon={ArrowUturnLeftIcon} loading={restore.isLoading && restore.variables === it.id} onClick={() => restore.mutate(it.id)}>{t('restore')}</Button>
                    <Button size="sm" variant="ghost" icon={TrashIcon} aria-label={t('purge')} onClick={() => setPurging(it)} />
                  </div>
                </li>
              )
            })}
          </ul>
          <Pager page={q.data.page} total={q.data.total} limit={q.data.limit} onPage={setPage} />
        </>)}
      <ConfirmDialog open={!!purging} onClose={() => setPurging(null)} onConfirm={() => { if (purging) purge.mutate(purging.id) }}
        title={t('purge_title')} description={t('purge_desc')} confirmLabel={t('purge')} cancelLabel={tc('cancel')} destructive loading={purge.isLoading} />
    </Card>
  )
}

type Target = 'messages' | 'files' | 'audit'
interface Policy { target: Target; days: number | null; enabled: boolean; confirmed_at: string | null; last_run_at: string | null; last_deleted: number }
const TARGET_ICONS: Record<Target, React.ElementType> = { messages: ChatBubbleLeftRightIcon, files: DocumentIcon, audit: ClipboardDocumentListIcon }

function RetentionTab() {
  const { t } = useT(messages)
  const q = useQuery<{ policies: Policy[] }>('gov-retention', () => axios.get('/api/governance/retention').then(r => r.data), { retry: false })
  if (q.isError) return <Card><CrmErrorState error={q.error} onRetry={() => q.refetch()} /></Card>
  if (q.isLoading || !q.data) return <Card><Skeleton lines={8} /></Card>
  return (
    <>
      <Card variant="muted">
        <div className="flex gap-3">
          <ExclamationTriangleIcon className="mt-0.5 h-5 w-5 shrink-0 text-warning" aria-hidden="true" />
          <div><p className="text-sm font-semibold text-ink">{t('ret_title')}</p><p className="mt-1 text-sm text-body">{t('ret_desc')}</p></div>
        </div>
      </Card>
      <div className="grid gap-6 lg:grid-cols-3">
        {q.data.policies.map(p => <PolicyCard key={p.target} p={p} />)}
      </div>
    </>
  )
}

function PolicyCard({ p }: { p: Policy }) {
  const { t, fmtNumber, fmtDate, fmtRelative } = useT(messages)
  const { t: tc } = useT(common)
  const govError = useGovError()
  const qc = useQueryClient()
  const [days, setDays] = useState(String(p.days ?? (p.target === 'audit' ? 730 : 365)))
  const [preview, setPreview] = useState<{ count: number; cutoff: string } | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [typed, setTyped] = useState('')
  const n = Number(days)
  const valid = Number.isInteger(n) && n >= 7 && n <= 3650
  const prev = useMutation(() => axios.post('/api/governance/retention', { target: p.target, days: n, action: 'preview' }).then(r => r.data), {
    onSuccess: d => setPreview(d), onError: (e: unknown) => void toast.error(govError(e)),
  })
  const enable = useMutation(() => axios.post('/api/governance/retention', { target: p.target, days: n, action: 'enable', confirm: typed }), {
    onSuccess: () => { toast.success(t(p.enabled ? 'changed_toast' : 'enabled_toast')); setConfirming(false); setTyped(''); qc.invalidateQueries('gov-retention') },
    onError: (e: unknown) => void toast.error(govError(e)),
  })
  const disable = useMutation(() => axios.post('/api/governance/retention', { target: p.target, action: 'disable' }), {
    onSuccess: () => { toast.success(t('disabled_toast')); qc.invalidateQueries('gov-retention') },
    onError: (e: unknown) => void toast.error(govError(e)),
  })
  const Icon = TARGET_ICONS[p.target]
  return (
    <Card>
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="flex h-9 w-9 items-center justify-center rounded-[10px] bg-chip text-brand-ink"><Icon className="h-5 w-5" aria-hidden="true" /></span>
          <div><p className="font-semibold text-ink">{t(`target_${p.target}`)}</p><p className="text-xs text-muted">{t(`target_${p.target}_d`)}</p></div>
        </div>
        <Badge size="sm" dot tone={p.enabled ? 'success' : 'neutral'}>{p.enabled ? t('active') : t('inactive')}</Badge>
      </div>
      <div className="mt-5 flex flex-col gap-3">
        <Field label={t('older_than')}>
          <Input type="number" dir="ltr" min={7} max={3650} value={days} invalid={!valid} onChange={e => { setDays(e.target.value); setPreview(null) }} />
        </Field>
        {preview && (
          <p className="rounded-xl bg-surface-2 px-3 py-2 text-sm text-body">
            {preview.count > 0 ? t('preview_result', { n: fmtNumber(preview.count), date: fmtDate(preview.cutoff) }) : t('preview_none')}
          </p>
        )}
        {p.enabled && <p className="flex items-center gap-1.5 text-xs text-muted"><CheckCircleIcon className="h-4 w-4" aria-hidden="true" />{p.last_run_at ? t('last_run', { when: fmtRelative(p.last_run_at), n: fmtNumber(p.last_deleted) }) : t('never_run')}</p>}
        {p.enabled && n !== p.days && valid && !preview && <p className="text-xs text-muted">{t('ret_changed', { days: fmtNumber(p.days ?? 0) })}</p>}
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" disabled={!valid} loading={prev.isLoading} onClick={() => prev.mutate()}>{t('preview')}</Button>
          {p.enabled
            ? <>
              {n !== p.days && <Button size="sm" variant="danger" disabled={!valid || !preview} onClick={() => setConfirming(true)}>{tc('save')}</Button>}
              <Button size="sm" variant="ghost" loading={disable.isLoading} onClick={() => disable.mutate()}>{t('disable')}</Button>
            </>
            : <Button size="sm" variant="danger" disabled={!valid || !preview} onClick={() => setConfirming(true)}>{t('enable')}</Button>}
        </div>
      </div>
      <Modal open={confirming} onClose={() => { setConfirming(false); setTyped('') }} icon={ExclamationTriangleIcon} size="sm" title={t(p.enabled ? 'confirm_change_title' : 'confirm_title')}
        description={t('confirm_desc', { target: t(`target_${p.target}`), days: fmtNumber(n) })}
        footer={<><Button variant="secondary" onClick={() => { setConfirming(false); setTyped('') }}>{tc('cancel')}</Button>
          <Button variant="danger" disabled={typed !== 'DELETE'} loading={enable.isLoading} onClick={() => enable.mutate()}>{p.enabled ? tc('save') : t('enable')}</Button></>}>
        <Field label={t('confirm_label')}><Input dir="ltr" value={typed} onChange={e => setTyped(e.target.value)} autoFocus /></Field>
      </Modal>
    </Card>
  )
}
