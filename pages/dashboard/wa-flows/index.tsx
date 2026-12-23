import { useMemo, useState } from 'react'
import Link from 'next/link'
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  ArrowPathIcon, CalendarDaysIcon, ChatBubbleLeftRightIcon, CheckBadgeIcon, DocumentTextIcon, EllipsisHorizontalIcon,
  ExclamationTriangleIcon, NoSymbolIcon, PaperAirplaneIcon, PencilSquareIcon, PlusIcon, RocketLaunchIcon, Squares2X2Icon, TrashIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import {
  Badge, Button, Card, ConfirmDialog, DataTable, Dropdown, EmptyState, Modal, PageHeader, Select, Skeleton, StatCard, Tabs, TabPanel, cn, type Column,
} from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/wa-flows/common'
import { FlowsGate, LANG_NAMES, SEND_TONE, STATUS_TONE, useFlowErrText, type FlowItem, type FlowKind, type FlowSend, type FlowsOverview } from '@/components/wa-flows/shared'
import { SendFlowModal } from '@/components/wa-flows/SendFlowModal'

const KIND_ICON: Record<FlowKind, React.ElementType> = { booking: CalendarDaysIcon, quote: DocumentTextIcon }

function NewFlowModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useT(messages)
  const choices: { kind: FlowKind; title: string; desc: string }[] = [
    { kind: 'booking', title: t('new_booking'), desc: t('new_booking_desc') },
    { kind: 'quote', title: t('new_quote'), desc: t('new_quote_desc') },
  ]
  return (
    <Modal open={open} onClose={onClose} title={t('new_flow')} icon={PlusIcon}>
      <div className="grid gap-3 sm:grid-cols-2">
        {choices.map(c => {
          const Icon = KIND_ICON[c.kind]
          return (
            <Link key={c.kind} href={`/dashboard/wa-flows/new?kind=${c.kind}`}
              className="group flex flex-col gap-3 rounded-card border border-line bg-surface p-4 transition hover:border-brand hover:shadow-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand">
              <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-chip text-brand-ink transition group-hover:bg-brand-gradient group-hover:text-[#04282C]"><Icon className="h-6 w-6" aria-hidden="true" /></span>
              <span className="text-base font-semibold text-ink">{c.title}</span>
              <span className="text-sm text-muted">{c.desc}</span>
            </Link>
          )
        })}
      </div>
    </Modal>
  )
}

function FlowCard({ f, numberName, canEdit, busy, onSend, onAction }: {
  f: FlowItem; numberName: string; canEdit: boolean; busy: boolean
  onSend: (f: FlowItem) => void
  onAction: (f: FlowItem, a: 'publish' | 'refresh' | 'deprecate' | 'delete') => void
}) {
  const { t, fmtDate, fmtNumber } = useT(messages)
  const Icon = KIND_ICON[f.kind]
  const live = f.status === 'published'
  const numberGone = !f.instance_id
  const canPublish = !numberGone && (!live || f.pending_changes)
  const errors = f.validation_errors || []
  const more = [
    ...(f.meta_flow_id && !numberGone ? [{ label: t('refresh'), icon: ArrowPathIcon, onClick: () => onAction(f, 'refresh') }] : []),
    ...(f.status === 'published' ? [{ label: t('deprecate'), icon: NoSymbolIcon, onClick: () => onAction(f, 'deprecate') }] : []),
    { label: t('delete'), icon: TrashIcon, danger: true, divider: !!f.meta_flow_id, onClick: () => onAction(f, 'delete') },
  ]
  return (
    <Card padding="none" className={cn('flex flex-col overflow-hidden', f.status === 'deprecated' && 'opacity-75')}>
      <div className="flex flex-1 flex-col gap-4 p-5">
        <div className="flex items-start gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-chip text-brand-ink"><Icon className="h-6 w-6" aria-hidden="true" /></span>
          <div className="min-w-0 flex-1">
            <h3 className="line-clamp-2 break-words text-base font-semibold text-ink" dir="auto">{f.name}</h3>
            <p className="mt-0.5 truncate text-xs text-muted">{t(f.kind === 'booking' ? 'kind_booking' : 'kind_quote')} · {LANG_NAMES[f.language]} · <bdi dir="auto">{numberName}</bdi></p>
          </div>
          <Badge size="sm" tone={STATUS_TONE[f.status]} dot>{t(`status_${f.status}` as 'status_draft')}</Badge>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-xl bg-surface-2 px-3 py-2.5">
            <p className="tabular text-lg font-bold text-ink">{fmtNumber(f.sends_count)}</p>
            <p className="text-xs text-muted">{t('stat_sends')}</p>
          </div>
          <div className="rounded-xl bg-surface-2 px-3 py-2.5">
            <p className="tabular text-lg font-bold text-ink">{fmtNumber(f.responses_count)}</p>
            <p className="text-xs text-muted">{t('stat_responses')}</p>
          </div>
        </div>
        {(f.status === 'error' || f.status === 'published') && errors.length > 0 && (
          <div className="rounded-xl border border-danger/25 bg-danger-bg p-3 text-xs text-danger">
            <p className="mb-1 flex items-center gap-1.5 font-semibold"><ExclamationTriangleIcon className="h-4 w-4" aria-hidden="true" />{t('validation_title', { n: errors.length })}</p>
            {f.status === 'published' && <p className="mb-1">{t('live_kept')}</p>}
            <ul className="flex flex-col gap-0.5">
              {errors.slice(0, 4).map((e, i) => <li key={i} className="break-words" dir="ltr">{e.message || e.error}{e.line ? ` (${t('validation_line', { n: e.line })})` : ''}</li>)}
            </ul>
          </div>
        )}
        {numberGone && f.status !== 'deprecated' && (
          <p className="flex items-start gap-1.5 rounded-xl border border-warning/30 bg-warning-bg p-3 text-xs text-warning"><ExclamationTriangleIcon className="mt-px h-4 w-4 shrink-0" aria-hidden="true" />{t('number_gone')}</p>
        )}
        <p className="mt-auto text-xs text-muted">{f.published_at ? t('published_on', { date: fmtDate(f.published_at) }) : t('updated_on', { date: fmtDate(f.updated_at) })}</p>
      </div>
      {canEdit && (
        <div className="flex flex-wrap items-center gap-2 border-t border-line-soft px-4 py-3">
          {live && !numberGone && <Button size="sm" icon={PaperAirplaneIcon} onClick={() => onSend(f)}>{t('send')}</Button>}
          {canPublish && f.status !== 'deprecated' && (
            <Button size="sm" variant={f.status === 'published' ? 'secondary' : 'primary'} icon={RocketLaunchIcon} loading={busy} onClick={() => onAction(f, 'publish')}>
              {f.status === 'published' ? t('republish') : t('publish')}
            </Button>
          )}
          <Button size="sm" variant="ghost" icon={PencilSquareIcon} href={`/dashboard/wa-flows/${f.id}`}>{t('edit')}</Button>
          <div className="ms-auto">
            <Dropdown label={t('more')} align="end" items={more} trigger={<EllipsisHorizontalIcon className="h-5 w-5" aria-hidden="true" />} />
          </div>
        </div>
      )}
    </Card>
  )
}

function Responses({ flows }: { flows: FlowItem[] }) {
  const { t, fmtRelative, fmtDateTime, fmtDate, fmtNumber } = useT(messages)
  const [flowId, setFlowId] = useState('')
  const q = useInfiniteQuery<{ sends: FlowSend[]; next_cursor: string | null }>(['wa-flow-sends', flowId],
    ({ pageParam }) => axios.get('/api/wa-flows/sends', { params: { flow_id: flowId || undefined, limit: 50, cursor: pageParam } }).then(r => r.data),
    { keepPreviousData: true, getNextPageParam: p => p.next_cursor || undefined })
  const sends = q.data?.pages.flatMap(p => p.sends)
  const columns: Column<FlowSend>[] = [
    {
      key: 'contact', header: t('col_contact'), cell: s => (
        <div className="min-w-0">
          <p className="truncate font-medium text-ink" dir="auto">{s.contact?.name || <bdi dir="ltr">+{s.phone}</bdi>}</p>
          {s.contact?.name && <p className="tabular truncate text-xs text-muted" dir="ltr">+{s.phone}</p>}
        </div>
      ),
    },
    { key: 'flow', header: t('col_flow'), hideBelow: 'md', cell: s => <span className="truncate text-body" dir="auto">{s.flow?.name || '—'}</span> },
    { key: 'status', header: t('col_status'), cell: s => <Badge size="sm" tone={SEND_TONE[s.status]} dot>{t(`send_status_${s.status}` as 'send_status_sent')}</Badge> },
    {
      key: 'result', header: t('col_result'), hideBelow: 'sm', cell: s => {
        if (s.result?.appointment_id) return <Link className="text-sm font-medium text-link hover:underline" href="/dashboard/appointments">{t('result_appointment')}</Link>
        if (s.result?.deal_id) return <Link className="text-sm font-medium text-link hover:underline" href={`/dashboard/crm/deals?deal=${s.result.deal_id}`}>{t('result_deal')}</Link>
        if (s.result?.alternatives) return <span className="text-sm text-warning">{t('result_alternatives')}</span>
        if (s.status === 'responded') return <span className="text-sm text-muted">{t('result_error')}</span>
        if (s.status === 'failed') return <span className="line-clamp-1 text-xs text-danger" dir="auto">{s.error}</span>
        return <span className="text-muted">—</span>
      },
    },
    {
      key: 'answers', header: t('answers'), hideBelow: 'lg', cell: s => {
        const r = s.response || {}
        const vals = [r.starts_at ? fmtDateTime(r.starts_at) : null, r.product, r.quantity != null ? `× ${r.quantity}` : null, r.budget != null ? fmtNumber(r.budget) : null, r.deadline ? fmtDate(r.deadline) : null, r.email, r.notes]
          .filter((v): v is string => typeof v === 'string' && !!v).slice(0, 4)
        return vals.length ? <span className="line-clamp-2 max-w-[260px] text-xs text-muted" dir="auto">{vals.join(' · ')}</span> : <span className="text-muted">—</span>
      },
    },
    { key: 'sent', header: t('col_sent'), align: 'end', cell: s => <span className="whitespace-nowrap text-xs text-muted">{fmtRelative(s.created_at)}</span> },
  ]
  return (
    <Card padding="none">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line-soft p-4">
        <h2 className="text-base font-semibold text-ink">{t('tab_responses')}</h2>
        <div className="w-full sm:w-64">
          <Select aria-label={t('col_flow')} value={flowId} onChange={e => setFlowId(e.target.value)} options={[{ value: '', label: t('filter_all') }, ...flows.map(f => ({ value: f.id, label: f.name }))]} />
        </div>
      </div>
      {q.isError && !sends ? <LoadError onRetry={() => q.refetch()} /> : (
        <DataTable columns={columns} rows={sends} rowKey={s => s.id} loading={q.isLoading} minWidth={0}
          empty={<EmptyState icon={ChatBubbleLeftRightIcon} title={t('responses_empty')} description={t('responses_empty_desc')} />} />
      )}
      {q.hasNextPage && (
        <div className="flex flex-col items-center gap-2 border-t border-line-soft p-4">
          {q.isError && <p role="alert" className="text-sm text-danger">{t('action_failed')}</p>}
          <Button size="sm" variant="secondary" loading={q.isFetchingNextPage} onClick={() => q.fetchNextPage()}>{t('load_more')}</Button>
        </div>
      )}
    </Card>
  )
}

function FlowsHome({ o }: { o: FlowsOverview }) {
  const { t, fmtNumber } = useT(messages)
  const errText = useFlowErrText()
  const qc = useQueryClient()
  const canEdit = usePermissions().can('lead_capture', 'edit')
  const [tab, setTab] = useState('flows')
  const [creating, setCreating] = useState(false)
  const [sending, setSending] = useState<FlowItem | null>(null)
  const [confirm, setConfirm] = useState<{ f: FlowItem; a: 'publish' | 'deprecate' | 'delete' } | null>(null)
  const q = useQuery<{ flows: FlowItem[]; limit: number; used: number }>('wa-flows', () => axios.get('/api/wa-flows').then(r => r.data))
  const flows = q.data?.flows || []
  const numbers = useMemo(() => new Map((o.instances || []).map(i => [i.id, i.display_name || i.phone_number || ''])), [o.instances])
  const limit = q.data?.limit ?? o.limit
  const used = q.data?.used ?? o.used
  const atLimit = limit >= 0 && used >= limit
  const totals = flows.reduce((a, f) => ({ sends: a.sends + f.sends_count, responses: a.responses + f.responses_count, published: a.published + (f.status === 'published' ? 1 : 0) }), { sends: 0, responses: 0, published: 0 })
  const rate = totals.sends ? Math.round((totals.responses / totals.sends) * 100) : null

  const act = useMutation(({ f, a }: { f: FlowItem; a: 'publish' | 'refresh' | 'deprecate' | 'delete' }) =>
    (a === 'delete' ? axios.delete(`/api/wa-flows/${f.id}`) : axios.post(`/api/wa-flows/${f.id}/${a}`)).then(r => ({ a, data: r.data })), {
    onSuccess: ({ a, data }) => {
      qc.invalidateQueries('wa-flows'); qc.invalidateQueries('wa-flows-overview')
      setConfirm(null)
      if (a === 'publish') { const live = data?.flow?.status === 'published'; if (live && !data.flow.validation_errors?.length) toast.success(t('toast_published')); else toast.error(t(live ? 'toast_changes_failed' : 'toast_publish_errors')) }
      else toast.success(t(a === 'refresh' ? 'toast_refreshed' : a === 'deprecate' ? 'toast_deprecated' : 'toast_deleted'))
    },
    onError: (e: unknown) => { setConfirm(null); toast.error(errText(e, t('action_failed'))) },
  })
  const onAction = (f: FlowItem, a: 'publish' | 'refresh' | 'deprecate' | 'delete') => (a === 'deprecate' || a === 'delete' || (a === 'publish' && f.status === 'published') ? setConfirm({ f, a }) : act.mutate({ f, a }))

  return (
    <div className="flex flex-col gap-6">
      <PageHeader eyebrow={t('eyebrow')} title={t('title')} description={t('desc')}
        actions={canEdit && <Button icon={PlusIcon} onClick={() => setCreating(true)} disabled={atLimit}>{t('new_flow')}</Button>} />
      {atLimit && canEdit && (
        <div className="flex flex-wrap items-center gap-3 rounded-card border border-warning/30 bg-warning-bg p-4 text-sm text-warning">
          <ExclamationTriangleIcon className="h-5 w-5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1">{t('limit_reached', { limit })}</span>
          <Button size="sm" variant="secondary" href="/dashboard/billing">{t('upgrade_cta')}</Button>
        </div>
      )}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard label={t('stat_flows')} value={fmtNumber(used)} icon={Squares2X2Icon} sub={limit < 0 ? t('limit_unlimited') : t('limit_of', { used: fmtNumber(used), limit: fmtNumber(limit) })} loading={q.isLoading} />
        <StatCard label={t('stat_published')} value={fmtNumber(totals.published)} icon={CheckBadgeIcon} loading={q.isLoading} />
        <StatCard label={t('stat_sends')} value={fmtNumber(totals.sends)} icon={PaperAirplaneIcon} loading={q.isLoading} />
        <StatCard label={t('stat_rate')} value={rate === null ? '—' : `${fmtNumber(rate)}%`} icon={ChatBubbleLeftRightIcon} sub={t('responses_n', { n: fmtNumber(totals.responses) })} loading={q.isLoading} />
      </div>
      <Tabs value={tab} onChange={setTab} idPrefix="waf" aria-label={t('title')}
        tabs={[{ id: 'flows', label: t('tab_flows'), count: flows.length || undefined }, { id: 'responses', label: t('tab_responses') }]} />
      <TabPanel id="flows" active={tab} idPrefix="waf">
        {q.isError ? <Card><LoadError onRetry={() => q.refetch()} /></Card> : q.isLoading ? (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{[0, 1, 2].map(i => <Card key={i}><Skeleton lines={5} /></Card>)}</div>
        ) : flows.length === 0 ? (
          <EmptyState variant="card" icon={ChatBubbleLeftRightIcon} title={t('empty_title')} description={t('empty_desc')}
            action={canEdit ? <div className="flex flex-wrap justify-center gap-2">
              <Button icon={CalendarDaysIcon} href="/dashboard/wa-flows/new?kind=booking">{t('new_booking')}</Button>
              <Button variant="secondary" icon={DocumentTextIcon} href="/dashboard/wa-flows/new?kind=quote">{t('new_quote')}</Button>
            </div> : undefined} />
        ) : (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {flows.map(f => <FlowCard key={f.id} f={f} numberName={(f.instance_id && numbers.get(f.instance_id)) || t('number_missing')} canEdit={canEdit} busy={act.isLoading && act.variables?.f.id === f.id && act.variables?.a === 'publish'} onSend={setSending} onAction={onAction} />)}
          </div>
        )}
      </TabPanel>
      <TabPanel id="responses" active={tab} idPrefix="waf"><Responses flows={flows} /></TabPanel>

      {canEdit && <NewFlowModal open={creating} onClose={() => setCreating(false)} />}
      {canEdit && <SendFlowModal flow={sending} onClose={() => setSending(null)} />}
      <ConfirmDialog destructive={confirm?.a !== 'publish'} open={!!confirm} onClose={() => setConfirm(null)} onConfirm={() => { if (confirm) act.mutate(confirm) }}
        title={t(confirm?.a === 'delete' ? 'delete_title' : confirm?.a === 'publish' ? 'republish_title' : 'deprecate_title')}
        description={t(confirm?.a === 'delete' ? 'delete_desc' : confirm?.a === 'publish' ? 'republish_desc' : 'deprecate_desc')}
        confirmLabel={t(confirm?.a === 'delete' ? 'delete' : confirm?.a === 'publish' ? 'republish' : 'deprecate')} cancelLabel={t('cancel')} loading={act.isLoading} />
    </div>
  )
}

export default function WaFlowsPage() {
  const { t } = useT(messages)
  return (
    <DashboardLayout title={t('title')}>
      <FlowsGate>{o => <FlowsHome o={o} />}</FlowsGate>
    </DashboardLayout>
  )
}
