import { symbolOrder } from '@/lib/symbol-order'
import { useMemo, useState, useEffect } from 'react'
import { useRouter } from 'next/router'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  ArrowDownTrayIcon, ArrowTopRightOnSquareIcon, ArrowUturnLeftIcon, CalendarDaysIcon, CheckBadgeIcon, ClipboardDocumentIcon,
  ClockIcon, MapPinIcon, PaperAirplaneIcon, PencilSquareIcon, QrCodeIcon, TrashIcon, UserGroupIcon, UserPlusIcon, XCircleIcon, ChartPieIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import {
  Badge, Button, Card, Checkbox, ConfirmDialog, EmptyState, Field, Input, Modal, PageHeader, ProgressBar, SearchInput, Skeleton, StatCard, Tooltip,
} from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { LinkToCopy } from '@/components/appointments/LinkToCopy'
import { makeFormatters, toZoneInput } from '@/components/appointments/time'
import { SchedulingGate, useApiErrorText, useNotSentText, type Notified, type SchedulingOverview } from '@/components/appointments/SchedulingGate'
import { EventFormModal, type EventRecord } from '@/components/appointments/EventFormModal'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/appointments/events'
import common from '@/locales/dashboard/appointments/common'

type RegStatus = 'pending_payment' | 'registered' | 'checked_in' | 'cancelled'
interface Registration {
  id: string; name: string; phone: string; email: string | null; ticket_code: string; status: RegStatus
  checked_in_at: string | null; created_at: string; ticket_url: string
  /** Cancelled after it was paid. */
  refund_due?: boolean
}
interface Attendance { registered: number; checked_in: number; pending_payment: number; cancelled: number; rate: number }
interface EventView { event: EventRecord; timezone: string; registrations: Registration[]; attendance: Attendance }

const REG_TONE: Record<RegStatus, 'brand' | 'success' | 'warning' | 'neutral'> = {
  registered: 'brand', checked_in: 'success', pending_payment: 'warning', cancelled: 'neutral',
}

function AddAttendeeModal({ open, onClose, saving, paid, refused, onSave }: { open: boolean; onClose: () => void; saving: boolean; paid: boolean; refused: string | null; onSave: (b: Record<string, unknown>) => void }) {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const [f, setF] = useState({ name: '', phone: '', email: '', comp: false })
  useEffect(() => { if (open) setF({ name: '', phone: '', email: '', comp: false }) }, [open])
  const phoneOk = f.phone.replace(/[^0-9]/g, '').length >= 7
  const valid = f.name.trim() && phoneOk
  return (
    <Modal open={open} onClose={onClose} title={t('add_attendee')} description={t('add_desc')} icon={UserPlusIcon}
      footer={<><Button variant="secondary" onClick={onClose}>{tc('cancel')}</Button><Button type="submit" form="add-attendee" loading={saving} disabled={!valid}>{t('add')}</Button></>}>
      <form id="add-attendee" className="flex flex-col gap-4" onSubmit={e => { e.preventDefault(); if (valid) onSave({ action: 'add', name: f.name.trim(), phone: f.phone, email: f.email.trim(), comp: f.comp }) }}>
        <Field label={t('f_name')} required><Input value={f.name} maxLength={120} autoFocus onChange={e => setF({ ...f, name: e.target.value })} /></Field>
        <Field label={t('f_phone')} required error={f.phone && (!phoneOk || refused === f.phone) ? tc('err_invalid_phone') : undefined}>
          <Input type="tel" dir="ltr" inputMode="tel" value={f.phone} placeholder={t('f_phone_ph')} onChange={e => setF({ ...f, phone: e.target.value })} />
        </Field>
        <Field label={t('f_email')}><Input type="email" dir="ltr" value={f.email} onChange={e => setF({ ...f, email: e.target.value })} /></Field>
        {paid && <Checkbox checked={f.comp} onChange={e => setF({ ...f, comp: e.target.checked })} label={t('f_comp')} description={t('f_comp_desc')} />}
      </form>
    </Modal>
  )
}

function csvCell(v: unknown): string {
  const s = v === null || v === undefined ? '' : String(v)
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s // no formula injection in spreadsheets
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

function EventDetail({ id, o, canEdit }: { id: string; o: SchedulingOverview; canEdit: boolean }) {
  const { t, fmtNumber, locale } = useT(messages)
  const { t: tc } = useT(common)
  const errText = useApiErrorText()
  const notSent = useNotSentText()
  const qc = useQueryClient()
  const router = useRouter()
  const [search, setSearch] = useState('')
  const [editing, setEditing] = useState(false)
  const [adding, setAdding] = useState(false)
  const [toDelete, setToDelete] = useState(false)
  const [toCancel, setToCancel] = useState<Registration | null>(null)
  const [refused, setRefused] = useState<string | null>(null)
  const [over, setOver] = useState<Record<string, unknown> | null>(null)
  // A ticket or payment link that WhatsApp did not deliver.
  const [handOver, setHandOver] = useState<{ warning: string | null; name: string; payUrl: string | null; ticketUrl: string | null } | null>(null)
  const key = ['crm-event', id]
  const q = useQuery<EventView>(key, () => axios.get(`/api/events/${id}`).then(r => r.data), { refetchInterval: 30_000 })

  const tz = q.data?.timezone || String(o.settings?.timezone || 'UTC')
  const fmtDateTime = useMemo(() => makeFormatters(locale, tz), [locale, tz]).dateTime

  const put = useMutation((body: Record<string, unknown>) => axios.put(`/api/events/${id}`, body).then(r => r.data), {
    onSuccess: (d: EventView) => { qc.setQueryData(key, d); qc.invalidateQueries('crm-events'); setEditing(false); toast.success(t('updated')) },
    onError: (e: unknown) => void toast.error(errText(e, t('save_failed'))),
  })
  const act = useMutation((body: Record<string, unknown>) => axios.post(`/api/events/${id}`, body).then(r => r.data), {
    onSuccess: (d: EventView & { sent?: boolean; added?: boolean; notified?: Notified; pay_url?: string | null }, body) => {
      if (d?.event) qc.setQueryData(key, d)
      qc.invalidateQueries('crm-events')
      if (body.action === 'resend') toast.success(regs.find(r => r.id === body.registration_id)?.status === 'pending_payment' ? t('pay_resent') : t('resent'))
      if (body.action === 'refunded') toast.success(t('refund_marked'))
      if (body.action === 'add') {
        setAdding(false); setOver(null)
        const warning = notSent(d.notified)
        if (d.added === false) toast(d.notified?.sent ? t('added_before') : t('added_before_plain'))
        else toast.success(t('added'))
        if (warning) {
          const tail = String(body.phone).replace(/[^0-9]/g, '').slice(-8)
          const reg = d.registrations.find(r => r.status !== 'cancelled' && r.phone.endsWith(tail))
          setHandOver({ warning, name: String(body.name), payUrl: d.pay_url || null, ticketUrl: !d.pay_url && reg ? reg.ticket_url : null })
        }
      }
      if (body.action === 'cancel') setToCancel(null)
    },
    onError: (e: unknown, body) => {
      const code = (e as { response?: { data?: { code?: string } } })?.response?.data?.code
      if (body.action === 'add' && code === 'full' && !body.over) { setAdding(false); setOver(body) }
      else if (body.action === 'add' && code === 'invalid_phone') setRefused(String(body.phone))
      else toast.error(errText(e, t('action_failed')))
    },
  })
  const del = useMutation(() => axios.delete(`/api/events/${id}`), {
    onSuccess: () => { qc.invalidateQueries('crm-events'); toast.success(t('deleted')); router.push('/dashboard/events') },
    onError: (e: unknown) => void toast.error(errText(e, t('save_failed'))),
  })

  const regs = q.data?.registrations || []
  const filtered = useMemo(() => {
    const s = search.trim().toLowerCase()
    if (!s) return regs
    const digits = s.replace(/[^0-9]/g, '')
    return regs.filter(r => r.name.toLowerCase().includes(s) || r.ticket_code.toLowerCase().includes(s) || (digits && r.phone.includes(digits)))
  }, [regs, search])

  if (q.isLoading) return <div className="flex flex-col gap-6"><Skeleton className="h-10 w-72" /><div className="grid grid-cols-2 gap-4 lg:grid-cols-5">{[0, 1, 2, 3, 4].map(i => <Card key={i}><Skeleton lines={2} /></Card>)}</div><Card><Skeleton lines={8} /></Card></div>
  if (!q.data) {
    const notFound = (q.error as { response?: { status?: number } })?.response?.status === 404
    return <Card>{notFound ? <EmptyState icon={CalendarDaysIcon} title={t('not_found')} action={<Button href="/dashboard/events" variant="secondary">{t('back')}</Button>} /> : <LoadError onRetry={() => q.refetch()} />}</Card>
  }

  const { event: ev, attendance: a } = q.data
  const past = new Date(ev.ends_at || ev.starts_at).getTime() < Date.now()
  const money = (n: number) => { try { return symbolOrder(new Intl.NumberFormat(locale, { style: 'currency', currency: ev.currency }).format(n)) } catch { return `${n} ${ev.currency}` } }
  const copy = () => navigator.clipboard?.writeText(ev.url).then(() => toast.success(t('copied')), () => {})

  const exportCsv = () => {
    const at = (iso: string | null) => toZoneInput(iso, tz).replace('T', ' ')
    const head = [t('col_name'), t('col_phone'), t('col_email'), t('col_code'), t('col_status'), t('col_in_tz', { column: t('col_registered'), tz }), t('col_in_tz', { column: t('col_checked'), tz })]
    const rows = regs.map(r => [r.name, r.phone, r.email || '', r.ticket_code, t(`st_${r.status}` as 'st_registered'), at(r.created_at), at(r.checked_in_at)])
    const csv = '﻿' + [head, ...rows].map(row => row.map(csvCell).join(',')).join('\n')
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url; link.download = `${ev.slug || 'event'}-attendance.csv`
    document.body.appendChild(link); link.click(); link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  return (
    <>
      <div className="flex flex-col gap-6">
        <PageHeader
          back={{ href: '/dashboard/events', label: t('back') }}
          title={<span className="flex flex-wrap items-center gap-3">{ev.title}
            {past ? <Badge tone="neutral">{t('past')}</Badge> : ev.is_published ? <Badge tone="success" dot>{t('published')}</Badge> : <Badge tone="warning">{t('draft')}</Badge>}
            {!past && !ev.registration_open && <Badge tone="neutral">{t('reg_closed')}</Badge>}
          </span>}
          description={
            <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span className="inline-flex items-center gap-1.5"><CalendarDaysIcon className="h-4 w-4" aria-hidden="true" />{fmtDateTime(ev.starts_at)}</span>
              {ev.venue && <span className="inline-flex items-center gap-1.5"><MapPinIcon className="h-4 w-4" aria-hidden="true" />{ev.venue}</span>}
              <span className="font-medium text-ink">{ev.price > 0 ? money(ev.price) : t('free')}</span>
            </span>
          }
          actions={
            <>
              <Tooltip content={t('copy_link')}><Button variant="secondary" size="icon" icon={ClipboardDocumentIcon} aria-label={t('copy_link')} onClick={copy} /></Tooltip>
              <Tooltip content={t('open_page')}><Button variant="secondary" size="icon" icon={ArrowTopRightOnSquareIcon} aria-label={t('open_page')} href={ev.url} target="_blank" rel="noopener noreferrer" /></Tooltip>
              {canEdit && <Tooltip content={t('edit_event')}><Button variant="secondary" size="icon" icon={PencilSquareIcon} aria-label={t('edit_event')} onClick={() => setEditing(true)} /></Tooltip>}
              {canEdit && <Tooltip content={tc('delete')}><Button variant="secondary" size="icon" icon={TrashIcon} aria-label={tc('delete')} className="hover:text-danger" onClick={() => setToDelete(true)} /></Tooltip>}
              {canEdit && <Button icon={QrCodeIcon} href={`/dashboard/events/${ev.id}/check-in`}>{t('check_in')}</Button>}
            </>
          }
        />

        <section aria-label={t('attendance')} className="flex flex-col gap-4">
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
            <StatCard label={t('stat_registered')} value={fmtNumber(a.registered)} icon={UserGroupIcon} sub={ev.capacity ? t('registered_of', { n: fmtNumber(a.registered + a.pending_payment), max: fmtNumber(ev.capacity) }) : undefined} />
            <StatCard label={t('stat_checked_in')} value={fmtNumber(a.checked_in)} icon={CheckBadgeIcon} />
            <StatCard label={t('stat_rate')} value={`${fmtNumber(a.rate)}%`} icon={ChartPieIcon} />
            <StatCard label={t('stat_pending')} value={fmtNumber(a.pending_payment)} icon={ClockIcon} />
            <StatCard label={t('stat_cancelled')} value={fmtNumber(a.cancelled)} icon={XCircleIcon} className="col-span-2 lg:col-span-1" />
          </div>
          <Card>
            <ProgressBar value={a.checked_in} max={Math.max(1, a.registered)} tone="gradient" size="md"
              label={t('progress_label', { n: fmtNumber(a.checked_in), total: fmtNumber(a.registered) })} showValue valueText={`${fmtNumber(a.rate)}%`} />
          </Card>
        </section>

        <Card padding="none">
          <div className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
            <h2 className="text-base font-semibold text-ink">{t('registrations')} <span className="tabular text-muted">({fmtNumber(regs.length)})</span></h2>
            <div className="flex flex-wrap items-center gap-2">
              {regs.length > 0 && <SearchInput value={search} onChange={setSearch} placeholder={t('search_ph')} size="sm" wrapperClassName="w-full sm:w-72" aria-label={t('search_ph')} />}
              {regs.length > 0 && <Button size="sm" variant="secondary" icon={ArrowDownTrayIcon} onClick={exportCsv}>{t('export_csv')}</Button>}
              {canEdit && <Button size="sm" icon={UserPlusIcon} onClick={() => setAdding(true)}>{t('add_attendee')}</Button>}
            </div>
          </div>
          {regs.some(r => r.refund_due) && (
            <p className="border-t border-line-soft bg-danger-bg/50 px-5 py-3 text-sm text-ink sm:px-6">{t('refund_hint', { n: fmtNumber(regs.filter(r => r.refund_due).length) })}</p>
          )}
          {regs.length === 0 ? (
            <EmptyState size="sm" icon={UserGroupIcon} title={t('no_regs_title')} description={t('no_regs_desc')} className="border-t border-line-soft"
              action={<Button size="sm" variant="secondary" icon={ClipboardDocumentIcon} onClick={copy}>{t('copy_link')}</Button>} />
          ) : filtered.length === 0 ? (
            <p className="border-t border-line-soft px-6 py-10 text-center text-sm text-muted">{t('no_results')}</p>
          ) : (
            <>
              {/* Desktop table */}
              <div className="hidden overflow-x-auto border-t border-line-soft md:block">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="bg-surface-2 text-start text-xs font-medium text-muted">
                      <th className="px-6 py-2.5 text-start font-medium">{t('col_name')}</th>
                      <th className="px-3 py-2.5 text-start font-medium">{t('col_phone')}</th>
                      <th className="px-3 py-2.5 text-start font-medium">{t('col_code')}</th>
                      <th className="px-3 py-2.5 text-start font-medium">{t('col_status')}</th>
                      <th className="px-3 py-2.5 text-start font-medium">{t('col_checked')}</th>
                      <th className="px-6 py-2.5"><span className="sr-only">…</span></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line-soft">
                    {filtered.map(r => (
                      <tr key={r.id} className="hover:bg-surface-2/60">
                        <td className="px-6 py-3"><p className="font-medium text-ink">{r.name}</p>{r.email && <p className="text-xs text-muted" dir="ltr">{r.email}</p>}</td>
                        <td className="tabular px-3 py-3 text-body" dir="ltr">+{r.phone}</td>
                        <td className="px-3 py-3"><code className="rounded-md bg-chip px-1.5 py-0.5 font-mono text-xs text-chip-ink" dir="ltr">{r.ticket_code}</code></td>
                        <td className="px-3 py-3"><Badge size="sm" tone={r.refund_due ? 'danger' : REG_TONE[r.status]}>{r.refund_due ? t('refund_due') : t(`st_${r.status}` as 'st_registered')}</Badge></td>
                        <td className="tabular px-3 py-3 text-muted">{r.checked_in_at ? fmtDateTime(r.checked_in_at) : '—'}</td>
                        <td className="px-6 py-3"><RegActions r={r} canEdit={canEdit} onAct={(action) => action === 'cancel' ? setToCancel(r) : act.mutate({ action, registration_id: r.id })} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {/* Mobile list */}
              <ul className="divide-y divide-line-soft border-t border-line-soft md:hidden">
                {filtered.map(r => (
                  <li key={r.id} className="flex items-start gap-3 px-5 py-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="truncate font-medium text-ink" dir="auto">{r.name}</p>
                        <Badge size="sm" tone={r.refund_due ? 'danger' : REG_TONE[r.status]}>{r.refund_due ? t('refund_due') : t(`st_${r.status}` as 'st_registered')}</Badge>
                      </div>
                      <p className="mt-0.5 text-xs text-muted"><span dir="ltr">+{r.phone}</span> · <code className="font-mono" dir="ltr">{r.ticket_code}</code></p>
                      {r.checked_in_at && <p className="text-xs text-muted">{fmtDateTime(r.checked_in_at)}</p>}
                    </div>
                    <RegActions r={r} canEdit={canEdit} onAct={(action) => action === 'cancel' ? setToCancel(r) : act.mutate({ action, registration_id: r.id })} />
                  </li>
                ))}
              </ul>
            </>
          )}
        </Card>
      </div>

      <EventFormModal open={editing} onClose={() => setEditing(false)} event={ev} defaultCurrency={String(o.settings?.currency || 'USD')} tz={tz} saving={put.isLoading} onSave={body => put.mutate(body)} />
      <AddAttendeeModal open={adding} onClose={() => setAdding(false)} saving={act.isLoading && act.variables?.action === 'add'} paid={ev.price > 0} refused={refused} onSave={b => act.mutate(b)} />
      <ConfirmDialog open={!!over} onClose={() => setOver(null)} onConfirm={() => { if (over) act.mutate({ ...over, over: true }) }} loading={act.isLoading && act.variables?.action === 'add'}
        title={t('over_title')} description={over ? t('over_desc', { max: fmtNumber(ev.capacity || 0), name: String(over.name) }) : undefined} confirmLabel={t('over_confirm')} cancelLabel={tc('cancel')} />
      <Modal open={!!handOver} onClose={() => setHandOver(null)} title={t('hand_over_title')} icon={PaperAirplaneIcon}
        footer={<Button onClick={() => setHandOver(null)}>{tc('close')}</Button>}>
        {handOver && (
          <div className="flex flex-col gap-4">
            {handOver.warning && <p role="alert" className="rounded-xl bg-warning-bg px-3 py-2.5 text-sm text-ink">{handOver.warning}</p>}
            {handOver.payUrl && <LinkToCopy label={t('hand_over_pay', { name: handOver.name })} url={handOver.payUrl} />}
            {handOver.ticketUrl && <LinkToCopy label={t('hand_over_ticket', { name: handOver.name })} url={handOver.ticketUrl} />}
          </div>
        )}
      </Modal>
      <ConfirmDialog destructive open={toDelete} onClose={() => setToDelete(false)} onConfirm={() => del.mutate()} loading={del.isLoading}
        title={t('delete_title')} description={t('delete_desc', { name: ev.title })} confirmLabel={tc('delete')} cancelLabel={tc('cancel')} />
      <ConfirmDialog destructive open={!!toCancel} onClose={() => setToCancel(null)} onConfirm={() => { if (toCancel) act.mutate({ action: 'cancel', registration_id: toCancel.id }) }}
        loading={act.isLoading && act.variables?.action === 'cancel'} title={t('cancel_reg_title')} description={toCancel ? t('cancel_reg_desc', { name: toCancel.name }) : undefined}
        confirmLabel={t('act_cancel')} cancelLabel={tc('close')} />
    </>
  )
}

function RegActions({ r, canEdit, onAct }: { r: Registration; canEdit: boolean; onAct: (a: 'resend' | 'cancel' | 'undo_checkin' | 'refunded') => void }) {
  const { t } = useT(messages)
  const send = r.status === 'pending_payment' ? t('act_resend_pay') : t('act_resend')
  if (!canEdit) return null
  return (
    <div className="flex shrink-0 items-center justify-end gap-1">
      {r.refund_due && <Button size="xs" variant="secondary" onClick={() => onAct('refunded')}>{t('act_refunded')}</Button>}
      {(r.status === 'registered' || r.status === 'checked_in') && (
        <Tooltip content={t('copy_ticket')}><Button size="icon-sm" variant="ghost" icon={ClipboardDocumentIcon} aria-label={t('copy_ticket')} onClick={() => navigator.clipboard?.writeText(r.ticket_url).then(() => toast.success(t('copied')), () => {})} /></Tooltip>
      )}
      {r.status !== 'cancelled' && (
        <Tooltip content={send}><Button size="icon-sm" variant="ghost" icon={PaperAirplaneIcon} aria-label={send} onClick={() => onAct('resend')} /></Tooltip>
      )}
      {r.status === 'checked_in' && (
        <Tooltip content={t('act_undo')}><Button size="icon-sm" variant="ghost" icon={ArrowUturnLeftIcon} aria-label={t('act_undo')} onClick={() => onAct('undo_checkin')} /></Tooltip>
      )}
      {r.status !== 'cancelled' && r.status !== 'checked_in' && (
        <Tooltip content={t('act_cancel')}><Button size="icon-sm" variant="ghost" icon={XCircleIcon} aria-label={t('act_cancel')} className="hover:text-danger" onClick={() => onAct('cancel')} /></Tooltip>
      )}
    </div>
  )
}

export default function EventDetailPage() {
  const { t } = useT(messages)
  const router = useRouter()
  const canEdit = usePermissions().can('appointments', 'edit')
  const id = typeof router.query.id === 'string' ? router.query.id : ''
  // Same cache key as EventDetail: gives the layout the event title without a second request.
  const title = useQuery<EventView>(['crm-event', id], () => axios.get(`/api/events/${id}`).then(r => r.data), { enabled: !!id, retry: false, refetchInterval: 30_000 }).data?.event.title
  return (
    <DashboardLayout title={title || t('page_title')}>
      {id
        ? <SchedulingGate feature="events">{o => <EventDetail id={id} o={o} canEdit={canEdit} />}</SchedulingGate>
        : <Card><Skeleton lines={6} /></Card>}
    </DashboardLayout>
  )
}
