import { symbolOrder } from '@/lib/symbol-order'
import { useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/router'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  ArrowTopRightOnSquareIcon, CalendarDaysIcon, ClipboardDocumentIcon, MapPinIcon, PencilSquareIcon, PlusIcon, TicketIcon, UsersIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import { Badge, Button, Card, EmptyState, PageHeader, ProgressBar, Skeleton, Tooltip } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { OfficialTemplates } from '@/components/whatsapp/OfficialTemplates'
import { dateKeyIn, makeFormatters } from '@/components/appointments/time'
import { SchedulingGate, TimeZoneHint, useApiErrorText, type SchedulingOverview } from '@/components/appointments/SchedulingGate'
import { EventFormModal, type EventRecord } from '@/components/appointments/EventFormModal'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/appointments/events'

interface EventRow extends EventRecord { registered: number; checked_in: number; pending: number; created_at?: string }

function useMoney() {
  const { locale } = useT(messages)
  return (amount: number, currency: string) => {
    try { return symbolOrder(new Intl.NumberFormat(locale, { style: 'currency', currency }).format(amount)) } catch { return `${amount} ${currency}` }
  }
}

function EventsList({ o, canEdit }: { o: SchedulingOverview; canEdit: boolean }) {
  const { t, fmtNumber, locale } = useT(messages)
  const money = useMoney()
  const errText = useApiErrorText()
  const qc = useQueryClient()
  const router = useRouter()
  const [editing, setEditing] = useState<EventRecord | null | 'new'>(null)
  const q = useQuery<{ events: EventRow[]; limit: number; timezone: string }>('crm-events', () => axios.get('/api/events').then(r => r.data))
  const tz = q.data?.timezone || String(o.settings?.timezone || 'UTC')
  const fmtDateTime = useMemo(() => makeFormatters(locale, tz), [locale, tz]).dateTime
  const save = useMutation((p: { id: string | null; body: Record<string, unknown> }) =>
    (p.id ? axios.put(`/api/events/${p.id}`, p.body) : axios.post('/api/events', p.body)).then(r => r.data), {
    onSuccess: (d: { event: EventRecord }, p) => {
      qc.invalidateQueries('crm-events'); setEditing(null)
      toast.success(p.id ? t('updated') : t('created'))
      if (!p.id && d?.event?.id) router.push(`/dashboard/events/${d.event.id}`)
    },
    onError: (e: unknown) => void toast.error(errText(e, t('save_failed'))),
  })

  const events = q.data?.events || []
  const limit = q.data?.limit ?? o.access.maxEventsMonth
  const monthOf = (at: number) => dateKeyIn(at, tz).slice(0, 7)
  const usedThisMonth = events.filter(e => e.created_at && monthOf(Date.parse(e.created_at)) === monthOf(Date.now())).length
  const atLimit = limit >= 0 && usedThisMonth >= limit
  const now = Date.now()
  const copy = (url: string) => navigator.clipboard?.writeText(url).then(() => toast.success(t('copied')), () => {})

  return (
    <div className="flex flex-col gap-6">
      <PageHeader eyebrow={t('page_title')} title={t('title')} description={t('description')}
        actions={canEdit && events.length > 0 && <Button icon={PlusIcon} disabled={atLimit} onClick={() => setEditing('new')}>{t('new_event')}</Button>}>
        {q.data && events.length > 0 && (
          <p className="text-sm text-muted tabular">
            {limit < 0 ? t('limit_unlimited', { used: fmtNumber(usedThisMonth) }) : t('limit_label', { used: fmtNumber(usedThisMonth), max: fmtNumber(limit) })}
          </p>
        )}
      </PageHeader>

      {canEdit && o.access.appointments && <TimeZoneHint timezone={tz} />}

      {q.isError && !q.data ? <Card><LoadError onRetry={() => q.refetch()} /></Card>
        : q.isLoading ? <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{[0, 1, 2].map(i => <Card key={i}><Skeleton lines={5} /></Card>)}</div>
        : events.length === 0 ? (
          <EmptyState variant="card" icon={CalendarDaysIcon} title={t('empty_title')} description={t('empty_desc')}
            action={canEdit ? <Button icon={PlusIcon} disabled={atLimit} onClick={() => setEditing('new')}>{t('empty_action')}</Button> : undefined} />
        ) : (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {events.map(ev => {
              const past = new Date(ev.ends_at || ev.starts_at).getTime() < now
              const taken = ev.registered + ev.pending
              return (
                <Card key={ev.id} padding="none" className="flex flex-col overflow-hidden">
                  <Link href={`/dashboard/events/${ev.id}`} className="group block text-ink hover:text-ink">
                    <div className="relative h-28 overflow-hidden bg-deep-panel">
                      {ev.cover_url
                        // eslint-disable-next-line @next/next/no-img-element
                        ? <img src={ev.cover_url} alt="" onError={e => { e.currentTarget.style.display = 'none' }} className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]" />
                        : <div aria-hidden="true" className="absolute inset-0 bg-brand-gradient opacity-30" />}
                      <div className="absolute start-3 top-3 flex flex-wrap gap-1.5">
                        {past ? <Badge size="sm" tone="neutral">{t('past')}</Badge>
                          : ev.is_published ? <Badge size="sm" tone="success" dot>{t('published')}</Badge>
                          : <Badge size="sm" tone="warning">{t('draft')}</Badge>}
                        {!past && !ev.registration_open && <Badge size="sm" tone="neutral">{t('reg_closed')}</Badge>}
                      </div>
                    </div>
                    <div className="flex flex-col gap-2 px-5 pt-4">
                      <h3 className="line-clamp-2 text-base font-semibold">{ev.title}</h3>
                      <p className="flex items-center gap-1.5 text-sm text-muted"><CalendarDaysIcon className="h-4 w-4 shrink-0" aria-hidden="true" />{fmtDateTime(ev.starts_at)}</p>
                      {ev.venue && <p className="flex items-center gap-1.5 truncate text-sm text-muted"><MapPinIcon className="h-4 w-4 shrink-0" aria-hidden="true" /><span className="truncate">{ev.venue}</span></p>}
                    </div>
                  </Link>
                  <div className="mt-auto flex flex-col gap-3 px-5 pb-4 pt-3">
                    <div className="flex items-center justify-between gap-2 text-sm">
                      <span className="inline-flex items-center gap-1.5 font-semibold text-ink"><TicketIcon className="h-4 w-4 text-muted" aria-hidden="true" />{ev.price > 0 ? money(ev.price, ev.currency) : t('free')}</span>
                      <span className="tabular inline-flex items-center gap-1.5 text-muted"><UsersIcon className="h-4 w-4" aria-hidden="true" />
                        {ev.capacity ? t('registered_of', { n: fmtNumber(taken), max: fmtNumber(ev.capacity) }) : t('registered_n', { n: fmtNumber(taken) })}
                      </span>
                    </div>
                    {ev.capacity ? <ProgressBar value={taken} max={ev.capacity} size="xs" tone="gradient" /> : null}
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                      <span className="tabular">{t('checked_in_n', { n: fmtNumber(ev.checked_in) })}{ev.pending > 0 ? ` · ${t('pending_n', { n: fmtNumber(ev.pending) })}` : ''}</span>
                      <div className="flex items-center gap-1">
                        <Tooltip content={t('copy_link')}><Button size="icon-sm" variant="ghost" icon={ClipboardDocumentIcon} aria-label={t('copy_link')} onClick={() => copy(ev.url)} /></Tooltip>
                        <Tooltip content={t('open_page')}><Button size="icon-sm" variant="ghost" icon={ArrowTopRightOnSquareIcon} aria-label={t('open_page')} href={ev.url} target="_blank" rel="noopener noreferrer" /></Tooltip>
                        {canEdit && <Tooltip content={t('edit_event')}><Button size="icon-sm" variant="ghost" icon={PencilSquareIcon} aria-label={t('edit_event')} onClick={() => setEditing(ev)} /></Tooltip>}
                      </div>
                    </div>
                  </div>
                </Card>
              )
            })}
          </div>
        )}

      {events.length > 0 && <OfficialTemplates area="events" />}

      <EventFormModal open={editing !== null} onClose={() => setEditing(null)} event={editing === 'new' ? null : editing}
        defaultCurrency={String(o.settings?.currency || 'USD')} tz={tz} saving={save.isLoading}
        onSave={body => save.mutate({ id: editing && editing !== 'new' ? editing.id : null, body })} />
    </div>
  )
}

export default function EventsPage() {
  const { t } = useT(messages)
  const canEdit = usePermissions().can('appointments', 'edit')
  return (
    <DashboardLayout title={t('page_title')}>
      <SchedulingGate feature="events">{o => <EventsList o={o} canEdit={canEdit} />}</SchedulingGate>
    </DashboardLayout>
  )
}
