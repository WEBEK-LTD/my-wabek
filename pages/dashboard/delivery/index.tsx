import { useCallback, useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/router'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  ArrowsUpDownIcon, BanknotesIcon, CheckCircleIcon, ChevronLeftIcon, ChevronRightIcon, ExclamationTriangleIcon, InboxStackIcon,
  MapPinIcon, PlusIcon, TruckIcon, UserGroupIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import { Avatar, Badge, Button, Card, Checkbox, EmptyState, Input, PageHeader, ProgressBar, SearchInput, Select, Skeleton, StatCard, cn } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/delivery/board'
import common from '@/locales/dashboard/delivery/common'
import { DeliveryGate, DeliveryTabs, StatusBadge, shiftDay, todayIn, useDeliveryError, useMoney, type Courier, type Job, type SettingsResponse } from '@/components/delivery/shared'
import { TileMap, type MapPoint } from '@/components/delivery/TileMap'
import { JobPanel } from '@/components/delivery/JobPanel'

interface Cash { due: number; collected: number; currency: string | null }
interface Board {
  date: string; timezone: string; jobs: Job[]; couriers: Courier[]; store: { lat: number; lng: number } | null
  stats: { total: number; unassigned: number; assigned: number; out: number; delivered: number; failed: number; cash: Cash & { currencies: Cash[] } }
}
interface Ready { kind: 'commerce' | 'cod'; id: string; ref: string; customer_name: string | null; phone: string | null; address: string | null; has_location: boolean; zone_id: string | null; cod_amount: number; total: number; currency: string; created_at: string }

const PAGE = 100
const ACTIVE = ['assigned', 'picked_up', 'on_the_way']

function StopRow({ job, onOpen }: { job: Job; onOpen: () => void }) {
  const { t, fmtDate, locale } = useT(messages)
  const { t: tc } = useT(common)
  const money = useMoney()
  const time = (v: string) => new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(new Date(v))
  return (
    <li>
      <button type="button" onClick={onOpen} className="flex w-full items-center gap-3 rounded-xl px-2 py-2.5 text-start transition hover:bg-surface-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-teal">
        <span className={cn('tabular flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold',
          job.status === 'delivered' ? 'bg-success-bg text-success' : job.status === 'failed' ? 'bg-danger-bg text-danger' : 'bg-chip text-chip-ink')}>{job.sequence || '·'}</span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-2 text-sm font-medium text-ink"><span dir="auto" className="truncate">{job.customer_name || tc('unknown_customer')}</span><span className="tabular text-xs text-muted" dir="ltr">{tc('order_ref', { ref: job.order_ref || '' })}</span></span>
          <span className="block truncate text-xs text-muted" dir="auto">{[job.address_text, job.city].filter(Boolean).join(', ') || tc('no_address')}</span>
          <span className="mt-1 flex flex-wrap items-center gap-1.5">
            {job.carried && <Badge size="sm" tone="warning">{t('carried', { date: fmtDate(job.route_date) })}</Badge>}
            {job.status === 'on_the_way' && job.eta_at && <Badge size="sm" tone="brand">{t('eta', { time: time(job.eta_at) })}</Badge>}
            {job.cod_amount > 0 && <span className="tabular text-xs text-muted">{money(job.cod_amount, job.currency)}</span>}
          </span>
        </span>
        <StatusBadge status={job.status} />
      </button>
    </li>
  )
}

function AssignPanel({ couriers, date, canEdit, unassigned, onOpen }: { couriers: Courier[]; date: string; canEdit: boolean; unassigned: Job[]; onOpen: (id: string) => void }) {
  const { t, fmtNumber } = useT(messages)
  const { t: tc } = useT(common)
  const money = useMoney()
  const errText = useDeliveryError()
  const qc = useQueryClient()
  const [search, setSearch] = useState('')
  const [sel, setSel] = useState<Record<string, Ready>>({})
  const [courier, setCourier] = useState('auto')
  const [limit, setLimit] = useState(PAGE)
  const q = useQuery<{ orders: Ready[]; total: number }>(['delivery-assignable', search, limit], () => axios.get('/api/delivery/assignable', { params: { q: search || undefined, limit } }).then(r => r.data), { keepPreviousData: true })
  const orders = q.data?.orders || []
  const picked = Object.values(sel)
  const assign = useMutation(async () => {
    // In groups, as many as one request takes. What was planned leaves the selection at once, so a failed group can be sent again.
    const all: { created: Job[]; skipped: unknown[] } = { created: [], skipped: [] }
    for (let i = 0; i < picked.length; i += PAGE) {
      const part = picked.slice(i, i + PAGE)
      const r = (await axios.post('/api/delivery/jobs', { orders: part.map(o => ({ kind: o.kind, id: o.id })), courier_id: courier || null, route_date: date })).data as typeof all
      all.created.push(...r.created); all.skipped.push(...r.skipped)
      setSel(s => { const n = { ...s }; for (const o of part) delete n[o.id]; return n })
    }
    return all
  }, {
    onSuccess: r => {
      toast.success(t('assigned_n', { n: fmtNumber(r.created.length) }))
      if (r.skipped.length) toast(t('skipped_n', { n: fmtNumber(r.skipped.length) }))
      const left = r.created.filter(j => j.status === 'unassigned').length
      if (courier === 'auto' && left) toast(t('auto_left_n', { n: fmtNumber(left) }))
    },
    onError: (e) => { toast.error(errText(e)) },
    onSettled: () => { qc.invalidateQueries('delivery-board'); qc.invalidateQueries('delivery-assignable') },
  })
  const toggle = (o: Ready) => setSel(s => { const n = { ...s }; if (n[o.id]) delete n[o.id]; else n[o.id] = o; return n })

  return (
    <Card padding="none" className="flex flex-col lg:sticky lg:top-4">
      <div className="flex items-center justify-between gap-2 border-b border-line-soft px-4 py-3.5">
        <h2 className="text-[15px] font-semibold text-ink">{t('assign_title')}</h2>
        {picked.length > 0 && <Badge tone="brand">{t('selected_n', { n: fmtNumber(picked.length) })}</Badge>}
      </div>
      {unassigned.length > 0 && (
        <div className="border-b border-line-soft px-2 py-2">
          <p className="px-2 pb-1 pt-1 text-xs font-medium text-muted">{t('unassigned_jobs')}</p>
          <ul>{unassigned.map(j => <StopRow key={j.id} job={j} onOpen={() => onOpen(j.id)} />)}</ul>
        </div>
      )}
      <div className="flex flex-col gap-2 px-4 pt-3">
        <p className="text-xs font-medium text-muted">{t('ready_orders')}</p>
        <SearchInput value={search} onChange={v => { setSearch(v); setLimit(PAGE) }} placeholder={t('search_orders')} />
      </div>
      <div className="max-h-[440px] overflow-y-auto px-2 py-2">
        {q.isLoading ? <div className="px-2"><Skeleton lines={5} /></div> : q.isError ? <LoadError size="sm" onRetry={() => q.refetch()} /> : orders.length === 0 ? (
          <EmptyState icon={InboxStackIcon} title={t('no_ready')} description={t('no_ready_desc')} />
        ) : (
          <ul className="flex flex-col">
            {orders.map(o => (
              <li key={o.kind + o.id}>
                <label className={cn('flex cursor-pointer items-start gap-3 rounded-xl px-2 py-2.5 transition hover:bg-surface-2', sel[o.id] && 'bg-chip/60')}>
                  {canEdit && <Checkbox checked={!!sel[o.id]} onChange={() => toggle(o)} aria-label={tc('order_ref', { ref: o.ref })} className="mt-0.5" />}
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-x-2 text-sm font-medium text-ink"><span dir="auto" className="truncate">{o.customer_name || tc('unknown_customer')}</span><span className="tabular text-xs text-muted" dir="ltr">{tc('order_ref', { ref: o.ref })}</span></span>
                    <span className="block truncate text-xs text-muted" dir="auto">{o.address || tc('no_address')}</span>
                    <span className="mt-1 flex flex-wrap gap-1.5">
                      <Badge size="sm">{tc(`kind_${o.kind}`)}</Badge>
                      {o.has_location && <Badge size="sm" tone="info" icon={MapPinIcon}>{t('has_location')}</Badge>}
                      {o.cod_amount > 0 ? <Badge size="sm" tone="warning">{tc('cod', { amount: money(o.cod_amount, o.currency) })}</Badge> : <Badge size="sm" tone="success">{tc('prepaid')}</Badge>}
                    </span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        )}
        {!!q.data && q.data.total > orders.length && (
          <div className="flex flex-col items-center gap-1 px-2 pb-1 pt-3">
            <p className="text-xs text-muted">{t('ready_n', { n: fmtNumber(orders.length), total: fmtNumber(q.data.total) })}</p>
            {limit < 1000 && <Button size="sm" variant="ghost" loading={q.isFetching} onClick={() => setLimit(n => Math.min(1000, n + PAGE))}>{t('show_more')}</Button>}
          </div>
        )}
      </div>
      {canEdit && orders.length > 0 && (
        <div className="flex flex-col gap-2 border-t border-line-soft px-4 py-3">
          <div className="flex justify-between text-xs">
            <button type="button" className="font-medium text-brand-ink hover:underline" onClick={() => setSel(Object.fromEntries(orders.map(o => [o.id, o])))}>{t('select_all')}</button>
            {picked.length > 0 && <button type="button" className="text-muted hover:text-ink" onClick={() => setSel({})}>{t('clear')}</button>}
          </div>
          <Select aria-label={t('courier')} value={courier} onChange={e => setCourier(e.target.value)}
            options={[{ value: 'auto', label: t('auto_zone') }, ...couriers.filter(c => c.is_active).map(c => ({ value: c.id, label: c.name })), { value: '', label: t('no_courier_opt') }]} />
          <Button icon={TruckIcon} disabled={!picked.length} loading={assign.isLoading} onClick={() => assign.mutate()}>{t('assign')}{picked.length ? ` (${fmtNumber(picked.length)})` : ''}</Button>
        </div>
      )}
    </Card>
  )
}

function BoardView({ s }: { s: SettingsResponse }) {
  const { t, fmtNumber, fmtDate, locale } = useT(messages)
  const { t: tc } = useT(common)
  const money = useMoney()
  const errText = useDeliveryError()
  const router = useRouter()
  const qc = useQueryClient()
  const canEdit = usePermissions().can('delivery', 'edit')
  const tz = s.settings.timezone
  const today = todayIn(tz)
  const [date, setDate] = useState(today)
  const [openId, setOpenId] = useState<string | null>(null)
  // A notice opens its delivery, also when this page is already open.
  const asked = typeof router.query.job === 'string' ? router.query.job : null
  useEffect(() => { if (asked) setOpenId(asked) }, [asked])
  const closeJob = useCallback(() => {
    setOpenId(null)
    if (!asked) return
    const { job: _job, ...query } = router.query
    router.replace({ pathname: router.pathname, query }, undefined, { shallow: true })
  }, [asked, router])
  const q = useQuery<Board>(['delivery-board', date], () => axios.get('/api/delivery/board', { params: { date } }).then(r => r.data), { keepPreviousData: true, refetchInterval: 30_000 })
  const optimize = useMutation((courierId: string) => axios.post('/api/delivery/route', { courier_id: courierId, date, optimize: true }), {
    onSuccess: () => { toast.success(t('optimize_done')); qc.invalidateQueries('delivery-board') }, onError: (e) => { toast.error(errText(e)) },
  })
  const data = q.data
  const jobs = data?.jobs || []
  const couriers = data?.couriers || []
  const routes = useMemo(() => couriers.map(c => ({ c, jobs: jobs.filter(j => j.courier_id === c.id && j.status !== 'cancelled' && j.status !== 'unassigned') }))
    .filter(r => r.jobs.length || r.c.is_active), [couriers, jobs])
  const unassigned = jobs.filter(j => j.status === 'unassigned')
  const attention = jobs.filter(j => j.status === 'failed')
  const points: MapPoint[] = useMemo(() => {
    const p: MapPoint[] = []
    if (data?.store) p.push({ id: 'store', lat: data.store.lat, lng: data.store.lng, tone: 'store', label: '⌂' })
    for (const j of jobs) if (j.lat !== null && j.lng !== null && j.status !== 'cancelled') {
      p.push({ id: j.id, lat: j.lat, lng: j.lng, label: String(j.sequence || '·'), title: j.customer_name || '', onClick: () => setOpenId(j.id),
        tone: j.status === 'delivered' ? 'success' : j.status === 'failed' ? 'danger' : j.status === 'unassigned' ? 'warning' : 'brand' })
    }
    for (const c of couriers) if (c.last_lat !== null && c.last_lng !== null && c.last_seen_at && Date.now() - Date.parse(c.last_seen_at) < 3 * 3600_000) {
      p.push({ id: 'c' + c.id, lat: c.last_lat, lng: c.last_lng, tone: 'courier', label: c.name.trim().slice(0, 2), title: c.name })
    }
    return p
  }, [data?.store, jobs, couriers])
  const st = data?.stats

  return (
    <div className="flex flex-col gap-6">
      <PageHeader eyebrow={tc('eyebrow')} title={t('title')} description={t('desc')}
        actions={
          <div className="flex items-center gap-1.5">
            <Button variant="secondary" size="icon" aria-label={t('prev_day')} onClick={() => setDate(d => shiftDay(d, -1))}><ChevronRightIcon className="h-4 w-4 ltr:hidden" /><ChevronLeftIcon className="h-4 w-4 rtl:hidden" /></Button>
            <Input type="date" dir="ltr" aria-label={t('pick_date')} value={date} onChange={e => e.target.value && setDate(e.target.value)} className="w-[150px]" />
            <Button variant="secondary" size="icon" aria-label={t('next_day')} onClick={() => setDate(d => shiftDay(d, 1))}><ChevronLeftIcon className="h-4 w-4 ltr:hidden" /><ChevronRightIcon className="h-4 w-4 rtl:hidden" /></Button>
            {date !== today && <Button variant="ghost" size="sm" onClick={() => setDate(today)}>{t('today')}</Button>}
          </div>
        } />
      <DeliveryTabs />
      {q.isLoading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{[0, 1, 2, 3].map(i => <Card key={i}><Skeleton lines={2} /></Card>)}</div>
      ) : q.isError || !data || !st ? <Card><LoadError onRetry={() => q.refetch()} /></Card> : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
            <StatCard label={t('stat_total')} value={fmtNumber(st.total)} icon={MapPinIcon} sub={t('stat_total_sub', { n: fmtNumber(st.unassigned) })} subTone={st.unassigned ? 'warning' : 'muted'} />
            <StatCard label={t('stat_out')} value={fmtNumber(st.out)} icon={TruckIcon} sub={t('stat_out_sub', { n: fmtNumber(st.assigned) })} />
            <StatCard className="col-span-2 sm:col-span-1" label={t('stat_delivered')} value={fmtNumber(st.delivered)} icon={CheckCircleIcon} sub={t('stat_delivered_sub', { n: fmtNumber(st.failed) })} subTone={st.failed ? 'danger' : 'muted'} />
            <StatCard className="col-span-2 sm:col-span-1" label={t('stat_cash')} value={(st.cash.currencies.length ? st.cash.currencies : [st.cash]).map(c => money(c.collected, c.currency)).join(' + ')} icon={BanknotesIcon} sub={t('stat_cash_sub', { due: (st.cash.currencies.length ? st.cash.currencies : [st.cash]).map(c => money(c.due, c.currency)).join(' + ') })} />
          </div>
          <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
            <div className="flex min-w-0 flex-col gap-5">
              {points.some(p => p.id !== 'store') && <TileMap points={points} height={300} ariaLabel={t('map_aria')} />}
              {attention.length > 0 && (
                <Card padding="sm" className="border-danger/25">
                  <p className="flex items-center gap-2 px-2 pb-1 text-sm font-semibold text-danger"><ExclamationTriangleIcon className="h-4 w-4" aria-hidden="true" />{t('attention')}</p>
                  <ul>{attention.map(j => <StopRow key={j.id} job={j} onOpen={() => setOpenId(j.id)} />)}</ul>
                </Card>
              )}
              {couriers.length === 0 ? (
                <EmptyState variant="card" icon={UserGroupIcon} title={t('no_couriers')} description={t('no_couriers_desc')}
                  action={canEdit ? <Button icon={PlusIcon} href="/dashboard/delivery/couriers?new=1">{t('add_courier')}</Button> : undefined} />
              ) : routes.every(r => !r.jobs.length) ? (
                <EmptyState variant="card" icon={TruckIcon} title={t('routes_empty')} description={t('routes_empty_desc')} />
              ) : (
                <div className="grid gap-4 xl:grid-cols-2">
                  {routes.filter(r => r.jobs.length).map(({ c, jobs: list }) => {
                    const done = list.filter(j => j.status === 'delivered' || j.status === 'failed').length
                    const open = list.filter(j => ACTIVE.includes(j.status)).length
                    return (
                      <Card key={c.id} padding="none">
                        <div className="flex items-center gap-3 border-b border-line-soft px-4 py-3">
                          <Avatar name={c.name} size="sm" />
                          <div className="min-w-0 flex-1">
                            <p className="truncate font-semibold text-ink" dir="auto">{c.name}</p>
                            <p className="text-xs text-muted">{t('stops_n', { done: fmtNumber(done), total: fmtNumber(list.length) })}{c.last_seen_at ? ` · ${t('last_seen', { time: fmtDate(c.last_seen_at) === fmtDate(new Date()) ? new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(new Date(c.last_seen_at)) : fmtDate(c.last_seen_at) })}` : ''}</p>
                          </div>
                          {canEdit && open > 1 && <Button size="xs" variant="ghost" icon={ArrowsUpDownIcon} title={t('optimize_hint')} loading={optimize.isLoading && optimize.variables === c.id} onClick={() => optimize.mutate(c.id)}>{t('optimize')}</Button>}
                        </div>
                        <div className="px-4 pt-3"><ProgressBar value={list.length ? (done / list.length) * 100 : 0} size="sm" /></div>
                        <ul className="px-2 py-2">{list.map(j => <StopRow key={j.id} job={j} onOpen={() => setOpenId(j.id)} />)}</ul>
                      </Card>
                    )
                  })}
                </div>
              )}
            </div>
            <AssignPanel couriers={couriers} date={date} canEdit={canEdit} unassigned={unassigned} onOpen={setOpenId} />
          </div>
        </>
      )}
      <JobPanel jobId={openId} couriers={couriers} proofRules={s.settings} canEdit={canEdit} canManage={s.can_manage} onClose={closeJob} />
    </div>
  )
}

export default function DeliveryBoardPage() {
  return <DashboardLayout><DeliveryGate>{s => <BoardView s={s} />}</DeliveryGate></DashboardLayout>
}
