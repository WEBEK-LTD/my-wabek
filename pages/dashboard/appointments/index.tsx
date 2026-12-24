import { useMemo, useState } from 'react'
import { useQuery } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  CalendarDaysIcon, CheckCircleIcon, ChevronLeftIcon, ChevronRightIcon, ClipboardDocumentIcon, ExclamationTriangleIcon,
  LinkIcon, PlusIcon, QueueListIcon, ClockIcon, ArrowTrendingUpIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import { Button, Card, EmptyState, PageHeader, Select, Skeleton, StatCard, Tabs, cn } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/appointments/calendar'
import common from '@/locales/dashboard/appointments/common'
import { SchedulingGate, TimeZoneHint, type SchedulingOverview } from '@/components/appointments/SchedulingGate'
import { AppointmentsTabs } from '@/components/appointments/AppointmentsTabs'
import { AgendaList, MonthGrid, TimeGrid, type Column } from '@/components/appointments/CalendarViews'
import { NewAppointmentModal } from '@/components/appointments/NewAppointmentModal'
import { AppointmentPanel } from '@/components/appointments/AppointmentPanel'
import { addDays, addMonths, dateKeyIn, daysInRange, makeFormatters, monthStart, wallMinutes, wallToUtc, weekStart } from '@/components/appointments/time'
import { parseHHMM } from '@/lib/appointments/core'
import type { Appt, Service, Staff } from '@/components/appointments/types'

type View = 'day' | 'week' | 'month'

function Calendar({ o }: { o: SchedulingOverview }) {
  const { t, locale, lang, dir } = useT(messages)
  const { t: tc } = useT(common)
  const canEdit = usePermissions().can('appointments', 'edit')
  const tz: string = o.settings?.timezone || 'UTC'
  const fmt = useMemo(() => makeFormatters(locale, tz), [locale, tz])
  const [view, setView] = useState<View>('week')
  const [anchor, setAnchor] = useState(() => dateKeyIn(Date.now(), tz))
  const [staffFilter, setStaffFilter] = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  const [creating, setCreating] = useState<{ date?: string; minutes?: number; staffId?: string } | null>(null)

  const services = useQuery<{ services: Service[] }>('appt-services', () => axios.get('/api/appointments/services').then(r => r.data))
  const staffQ = useQuery<{ staff: Staff[] }>('appt-staff', () => axios.get('/api/appointments/staff').then(r => r.data))
  const serviceMap = useMemo(() => new Map((services.data?.services || []).map(s => [s.id, s])), [services.data])
  const staffList = (staffQ.data?.staff || []).filter(s => s.is_active)
  const staffMap = useMemo(() => new Map((staffQ.data?.staff || []).map(s => [s.id, s])), [staffQ.data])

  // Visible range (business time zone)
  const range = useMemo(() => {
    if (view === 'day') return { from: anchor, days: [anchor] }
    if (view === 'week') { const s = weekStart(anchor, lang); return { from: s, days: daysInRange(s, 7) } }
    const ms = monthStart(anchor)
    const gridStart = weekStart(ms, lang)
    const next = addMonths(ms, 1)
    let n = 35
    while (addDays(gridStart, n) < next) n += 7
    return { from: gridStart, days: daysInRange(gridStart, n) }
  }, [view, anchor, lang])
  const fromIso = new Date(wallToUtc(range.days[0], 0, tz)).toISOString()
  const toIso = new Date(wallToUtc(addDays(range.days[range.days.length - 1], 1), 0, tz)).toISOString()

  const appts = useQuery<{ appointments: Appt[] }>(['appointments', fromIso, toIso, staffFilter], () =>
    axios.get('/api/appointments', { params: { from: fromIso, to: toIso, staff_id: staffFilter || undefined } }).then(r => r.data),
    { keepPreviousData: true, refetchInterval: 60_000 })
  const list = appts.data?.appointments || []

  // Hours shown: working hours of the staff (8–20 by default), widened to fit appointments.
  const [startHour, endHour] = useMemo(() => {
    let lo = 24 * 60, hi = 0
    for (const s of staffList) for (const day of Object.values(s.working_hours || {})) for (const r of day || []) {
      const a = parseHHMM(r.start), b = parseHHMM(r.end)
      if (a === null || b === null) continue
      const overnight = b <= a
      lo = Math.min(lo, overnight ? 0 : a)
      hi = Math.max(hi, overnight ? 24 * 60 : b)
    }
    for (const a of list) { const s = wallMinutes(a.starts_at, tz); lo = Math.min(lo, s); hi = Math.max(hi, s + 60) }
    if (lo >= hi) { lo = 8 * 60; hi = 20 * 60 }
    return [Math.max(0, Math.floor(lo / 60) - (lo % 60 === 0 && lo > 0 ? 0 : 0)), Math.min(24, Math.ceil(hi / 60))]
  }, [staffList, list, tz])

  const today = dateKeyIn(Date.now(), tz)
  // Day view: one column per person, also for somebody switched off (or nobody) who still has appointments that day.
  const dayList = view === 'day' ? list.filter(a => dateKeyIn(Date.parse(a.starts_at), tz) === anchor) : []
  const gone = (staffQ.data?.staff || []).filter(s => !s.is_active && dayList.some(a => a.staff_id === s.id))
  const daySub = (color?: string) => <span className="inline-flex items-center gap-1">{color && <span className="h-2 w-2 rounded-full" style={{ background: color }} />}{fmt.dayMed(anchor)}</span>
  const columns: Column[] = view === 'day' && !staffFilter && staffList.length > 1
    ? [
      ...staffList.map(s => ({ key: s.id, dateKey: anchor, staffId: s.id, label: s.name, sub: daySub(s.color), today: anchor === today })),
      ...gone.map(s => ({ key: s.id, dateKey: anchor, staffId: s.id, label: t('col_inactive', { name: s.name }), sub: daySub(s.color), today: anchor === today })),
      ...(dayList.some(a => !a.staff_id || !staffMap.has(a.staff_id)) ? [{ key: 'none', dateKey: anchor, noStaff: true, label: t('col_no_staff'), sub: daySub(), today: anchor === today }] : []),
    ]
    : range.days.map(k => ({ key: k, dateKey: k, label: fmt.dayNum(k), sub: fmt.dayShort(k), today: k === today, staffId: staffFilter || undefined }))

  const step = (dir: 1 | -1) => setAnchor(a => view === 'day' ? addDays(a, dir) : view === 'week' ? addDays(a, 7 * dir) : addMonths(monthStart(a), dir))
  const label = view === 'day' ? fmt.dayLong(anchor) : view === 'month' ? fmt.month(anchor) : `${fmt.dayMed(range.days[0])} – ${fmt.dayMed(range.days[6])}`
  const stats = o.stats
  const setup = o.setup
  const needsSetup = !!setup && (setup.services === 0 || setup.staff === 0)
  const copyLink = () => o.booking_url && navigator.clipboard?.writeText(o.booking_url).then(() => toast.success(t('link_copied')))
  const statusLabel = (s: string) => tc(`status_${s}` as 'status_confirmed')

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow={tc('eyebrow')}
        title={t('title')}
        description={t('description')}
        actions={<>
          {o.booking_url && <Button variant="secondary" icon={LinkIcon} onClick={copyLink}>{t('copy_link')}</Button>}
          {canEdit && <Button icon={PlusIcon} onClick={() => setCreating({})} disabled={!services.data?.services?.some(s => s.is_active)}>{t('new_appointment')}</Button>}
        </>}
      >
        <AppointmentsTabs counts={{ waitlist: stats?.waitlist }} />
      </PageHeader>

      {needsSetup && (
        <Card padding="lg" className="relative overflow-hidden">
          <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-24 bg-brand-gradient opacity-[0.10]" />
          <div className="relative flex flex-col gap-4">
            <div>
              <h2 className="text-lg font-semibold text-ink">{t('setup_title')}</h2>
              <p className="text-sm text-muted">{t('setup_desc')}</p>
            </div>
            <ol className="grid gap-3 md:grid-cols-3">
              {[
                { done: (setup?.services || 0) > 0, label: t('setup_services'), href: '/dashboard/appointments/services' },
                { done: (setup?.staff || 0) > 0, label: t('setup_staff'), href: '/dashboard/appointments/staff' },
                { done: !!setup?.has_number, label: t('setup_number'), href: '/dashboard/instances' },
              ].map((s, i) => (
                <li key={i} className={cn('flex items-center gap-3 rounded-2xl border p-3.5', s.done ? 'border-success/30 bg-success-bg/40' : 'border-line bg-surface')}>
                  <span className={cn('flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-bold', s.done ? 'bg-success text-surface' : 'bg-chip text-chip-ink')}>
                    {s.done ? <CheckCircleIcon className="h-5 w-5" aria-hidden="true" /> : i + 1}
                  </span>
                  <span className="min-w-0 flex-1 text-sm font-medium text-ink">{s.label}</span>
                  {!s.done && canEdit && <Button size="xs" variant="secondary" href={s.href}>{t('setup_go')}</Button>}
                </li>
              ))}
            </ol>
          </div>
        </Card>
      )}

      {canEdit && <TimeZoneHint timezone={o.settings?.timezone} />}

      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <StatCard label={t('stat_today')} value={stats?.today ?? 0} sub={t('stat_today_sub')} icon={CalendarDaysIcon} />
        <StatCard label={t('stat_pending')} value={stats?.today_pending ?? 0} sub={t('stat_pending_sub')} icon={ClockIcon} subTone={stats?.today_pending ? 'warning' : 'muted'} />
        <StatCard label={t('stat_risk')} value={stats?.today_high_risk ?? 0} sub={t('stat_risk_sub')} icon={ExclamationTriangleIcon} subTone={stats?.today_high_risk ? 'danger' : 'muted'} />
        <StatCard label={t('stat_week')} value={stats?.week ?? 0} sub={t('stat_week_sub')} icon={ArrowTrendingUpIcon} />
      </div>

      <Card padding="none" className="overflow-hidden">
        <div className="flex flex-wrap items-center gap-3 border-b border-line-soft px-4 py-3 sm:px-5">
          <div className="flex items-center gap-1">
            <Button size="icon-sm" variant="ghost" icon={dir === 'rtl' ? ChevronRightIcon : ChevronLeftIcon} aria-label={t('prev')} onClick={() => step(-1)} />
            <Button size="sm" variant="secondary" onClick={() => setAnchor(today)}>{tc('today')}</Button>
            <Button size="icon-sm" variant="ghost" icon={dir === 'rtl' ? ChevronLeftIcon : ChevronRightIcon} aria-label={t('next')} onClick={() => step(1)} />
          </div>
          <h2 className="min-w-0 flex-1 text-sm font-semibold text-ink sm:text-base" aria-live="polite">{label}</h2>
          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
            {staffList.length > 1 && (
              <div className="w-full sm:w-[190px]"><Select size="sm" value={staffFilter} onChange={e => setStaffFilter(e.target.value)} aria-label={t('staff_filter')}
                options={[{ value: '', label: t('all_staff') }, ...staffList.map(s => ({ value: s.id, label: s.name }))]} /></div>
            )}
            <Tabs variant="segmented" size="sm" value={view} onChange={v => setView(v as View)} idPrefix="appt-view"
              tabs={[{ id: 'day', label: t('view_day') }, { id: 'week', label: t('view_week') }, { id: 'month', label: t('view_month') }]} aria-label={t('view_week')} />
          </div>
        </div>

        {(appts.isError && !appts.data) || (services.isError && !services.data) || (staffQ.isError && !staffQ.data) ? <LoadError onRetry={() => { appts.refetch(); services.refetch(); staffQ.refetch() }} /> : appts.isLoading || services.isLoading || staffQ.isLoading ? (
          <div className="p-5"><Skeleton lines={10} /></div>
        ) : (
          <>
            {view === 'month' ? (
              <MonthGrid days={range.days} monthKey={monthStart(anchor)} appts={list} tz={tz} fmt={fmt} services={serviceMap} staff={staffMap}
                onSelect={a => setSelected(a.id)} onDay={k => { setAnchor(k); setView('day') }} moreLabel={n => t('more', { n })} />
            ) : (
              <>
                <div className="hidden md:block">
                  <TimeGrid columns={columns} appts={list} tz={tz} fmt={fmt} services={serviceMap} staff={staffMap} startHour={startHour} endHour={Math.max(endHour, startHour + 1)}
                    onSelect={a => setSelected(a.id)} onSlot={canEdit ? (date, minutes, staffId) => setCreating({ date, minutes, staffId }) : undefined} nowLabel={tc('today')} />
                </div>
                <div className="md:hidden">
                  <AgendaList days={range.days} appts={list} tz={tz} fmt={fmt} services={serviceMap} staff={staffMap} onSelect={a => setSelected(a.id)}
                    emptyLabel={t('agenda_empty_day')} statusLabel={statusLabel} />
                </div>
              </>
            )}
            {list.length === 0 && !needsSetup && (
              <EmptyState size="sm" icon={QueueListIcon} title={t('empty_title')} description={t('empty_desc')} className="border-t border-line-soft" />
            )}
          </>
        )}
        <p className="border-t border-line-soft px-5 py-2.5 text-xs text-muted">{t('tz_note', { tz })}</p>
      </Card>

      {o.booking_url && (
        <Card padding="md" className="flex flex-wrap items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-chip text-brand-ink"><LinkIcon className="h-5 w-5" aria-hidden="true" /></span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-ink">{t('copy_link')}</p>
            <p className="truncate font-mono text-xs text-muted" dir="ltr">{o.booking_url}</p>
          </div>
          <Button size="sm" variant="secondary" icon={ClipboardDocumentIcon} onClick={copyLink}>{tc('copy')}</Button>
          <Button size="sm" variant="ghost" href={o.booking_url} target="_blank" rel="noopener noreferrer">{tc('open')}</Button>
        </Card>
      )}

      {canEdit && (
        <NewAppointmentModal open={!!creating} onClose={() => setCreating(null)} initial={creating} services={services.data?.services || []} staff={staffQ.data?.staff || []}
          tz={tz} currency={o.settings?.currency || 'USD'} depositsReady={!!o.access.deposits && !!o.settings?.payments_ready}
          depositSettings={{ deposit_type: o.settings?.deposit_type, deposit_value: Number(o.settings?.deposit_value) || 0 }} />
      )}
      <AppointmentPanel id={selected} onClose={() => setSelected(null)} services={serviceMap} staff={staffQ.data?.staff || []} tz={tz} canEdit={canEdit} />
    </div>
  )
}

export default function AppointmentsPage() {
  const { t } = useT(messages)
  return (
    <DashboardLayout title={t('page_title')}>
      <SchedulingGate feature="appointments">{o => <Calendar o={o} />}</SchedulingGate>
    </DashboardLayout>
  )
}
