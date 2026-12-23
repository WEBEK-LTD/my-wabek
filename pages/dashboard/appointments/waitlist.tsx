import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { PlusIcon, QueueListIcon, TrashIcon, PaperAirplaneIcon } from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import { Avatar, Badge, Button, Card, EmptyState, Field, Input, Modal, PageHeader, Select, Skeleton, Tabs, Tooltip } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/appointments/manage'
import cal from '@/locales/dashboard/appointments/calendar'
import common from '@/locales/dashboard/appointments/common'
import { apiFields, SchedulingGate, useApiErrorText, type SchedulingOverview } from '@/components/appointments/SchedulingGate'
import { AppointmentsTabs } from '@/components/appointments/AppointmentsTabs'
import { makeFormatters } from '@/components/appointments/time'
import type { Service, Staff } from '@/components/appointments/types'

interface Entry {
  id: string; service_id: string | null; staff_id: string | null; customer_name: string | null; customer_phone: string; preferred_date: string | null
  notes: string | null; status: 'waiting' | 'offered' | 'booked' | 'expired' | 'removed'; offer_starts_at: string | null; offer_expires_at: string | null; created_at: string
}
const TONE = { waiting: 'brand', offered: 'warning', booked: 'success', expired: 'neutral', removed: 'neutral' } as const

function AddModal({ open, onClose, services, staff }: { open: boolean; onClose: () => void; services: Service[]; staff: Staff[] }) {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const errText = useApiErrorText()
  const qc = useQueryClient()
  const [f, setF] = useState({ service_id: '', staff_id: '', name: '', phone: '', preferred_date: '', notes: '' })
  const [phoneError, setPhoneError] = useState('')
  useEffect(() => { if (open) { setF({ service_id: '', staff_id: '', name: '', phone: '', preferred_date: '', notes: '' }); setPhoneError('') } }, [open])
  // The first service is only a proposal: a refresh of the list never touches what was typed.
  const first = services[0]?.id || ''
  useEffect(() => { if (open && first) setF(x => (x.service_id ? x : { ...x, service_id: first })) }, [open, first])
  const service = services.find(s => s.id === f.service_id)
  const who = staff.filter(s => !service?.staff_ids.length || service.staff_ids.includes(s.id))
  const hidden = !!f.staff_id && !who.some(s => s.id === f.staff_id)
  useEffect(() => { if (hidden) setF(x => ({ ...x, staff_id: '' })) }, [hidden])
  const valid = f.service_id && f.phone.replace(/[^0-9]/g, '').length >= 7
  const save = useMutation(() => axios.post('/api/appointments/waitlist', { ...f, staff_id: f.staff_id || null, preferred_date: f.preferred_date || null }), {
    onSuccess: () => { qc.invalidateQueries('appt-waitlist'); qc.invalidateQueries('appointments-overview'); toast.success(t('wl_added')); onClose() },
    onError: (e: unknown) => { if (apiFields(e).includes('phone')) setPhoneError(tc('err_invalid_phone')); else toast.error(errText(e, t('save_failed'))) },
  })
  return (
    <Modal open={open} onClose={onClose} title={t('wl_add')} icon={QueueListIcon}
      footer={<div className="flex w-full justify-end gap-2"><Button variant="secondary" onClick={onClose}>{tc('cancel')}</Button><Button onClick={() => save.mutate()} loading={save.isLoading} disabled={!valid}>{tc('save')}</Button></div>}>
      <div className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('wl_service')} required><Select value={f.service_id} onChange={e => setF(x => ({ ...x, service_id: e.target.value }))} options={services.map(s => ({ value: s.id, label: s.name }))} /></Field>
          <Field label={t('wl_staff')}><Select value={f.staff_id} onChange={e => setF(x => ({ ...x, staff_id: e.target.value }))} options={[{ value: '', label: tc('any_staff') }, ...who.map(s => ({ value: s.id, label: s.name }))]} /></Field>
          <Field label={t('wl_name')}><Input value={f.name} maxLength={120} onChange={e => setF(x => ({ ...x, name: e.target.value }))} /></Field>
          <Field label={t('wl_phone')} error={phoneError || undefined} required><Input value={f.phone} inputMode="tel" dir="ltr" onChange={e => { setPhoneError(''); setF(x => ({ ...x, phone: e.target.value })) }} /></Field>
          <Field label={t('wl_date')}><Input type="date" dir="ltr" value={f.preferred_date} onChange={e => setF(x => ({ ...x, preferred_date: e.target.value }))} /></Field>
          <Field label={t('wl_notes')}><Input value={f.notes} maxLength={500} onChange={e => setF(x => ({ ...x, notes: e.target.value }))} /></Field>
        </div>
      </div>
    </Modal>
  )
}

function Waitlist({ o }: { o: SchedulingOverview }) {
  const { t, locale, fmtRelative } = useT(messages)
  const { t: tcal } = useT(cal)
  const errText = useApiErrorText()
  const qc = useQueryClient()
  const canEdit = usePermissions().can('appointments', 'edit')
  const tz = o.settings?.timezone || 'UTC'
  const fmt = useMemo(() => makeFormatters(locale, tz), [locale, tz])
  const [filter, setFilter] = useState<'open' | 'booked' | 'all'>('open')
  const [adding, setAdding] = useState(false)
  const q = useQuery<{ waitlist: Entry[] }>(['appt-waitlist', filter], () => axios.get('/api/appointments/waitlist', { params: { status: filter } }).then(r => r.data), { refetchInterval: 30_000 })
  const services = useQuery<{ services: Service[] }>('appt-services', () => axios.get('/api/appointments/services').then(r => r.data))
  const staffQ = useQuery<{ staff: Staff[] }>('appt-staff', () => axios.get('/api/appointments/staff').then(r => r.data))
  const svc = new Map((services.data?.services || []).map(s => [s.id, s]))
  const stf = new Map((staffQ.data?.staff || []).map(s => [s.id, s]))
  const remove = useMutation((id: string) => axios.delete(`/api/appointments/waitlist/${id}`), {
    onSuccess: () => { qc.invalidateQueries('appt-waitlist'); qc.invalidateQueries('appointments-overview'); toast.success(t('wl_removed')) },
    onError: (e: unknown) => void toast.error(errText(e, t('save_failed'))),
  })
  const list = q.data?.waitlist || []

  return (
    <div className="flex flex-col gap-6">
      <PageHeader eyebrow={tcal('title')} title={t('wl_title')} description={t('wl_desc')}
        actions={canEdit && <Button icon={PlusIcon} onClick={() => setAdding(true)} disabled={!services.data?.services?.some(s => s.is_active)}>{t('wl_add')}</Button>}>
        <AppointmentsTabs counts={{ waitlist: o.stats?.waitlist }} />
      </PageHeader>
      {o.settings && !o.settings.waitlist_enabled && <div className="rounded-2xl border border-warning/30 bg-warning-bg px-4 py-3 text-sm text-warning">{t('wl_disabled')}</div>}
      <Card padding="none">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 sm:px-6">
          <Tabs variant="segmented" size="sm" value={filter} onChange={v => setFilter(v as typeof filter)} idPrefix="wl"
            tabs={[{ id: 'open', label: t('wl_filter_open') }, { id: 'booked', label: t('wl_filter_booked') }, { id: 'all', label: t('wl_filter_all') }]} aria-label={t('wl_title')} />
        </div>
        {q.isError && !q.data ? <LoadError onRetry={() => q.refetch()} title={t('load_failed')} /> : q.isLoading ? <div className="p-5"><Skeleton lines={5} /></div> : list.length === 0 ? (
          <EmptyState size="sm" icon={QueueListIcon} title={t('wl_empty')} description={t('wl_empty_desc')} className="border-t border-line-soft" />
        ) : (
          <ol className="divide-y divide-line-soft border-t border-line-soft">
            {list.map((w, i) => {
              const s = w.service_id ? svc.get(w.service_id) : undefined
              return (
                <li key={w.id} className="flex flex-wrap items-center gap-3 px-5 py-3.5 sm:px-6">
                  {filter === 'open' && <span className="tabular w-8 shrink-0 text-center text-sm font-bold text-muted">{t('position', { n: i + 1 })}</span>}
                  <Avatar name={w.customer_name || w.customer_phone} size="sm" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-ink" dir="auto">{w.customer_name || `+${w.customer_phone}`}</p>
                    <p className="truncate text-xs text-muted">
                      <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full" style={{ background: s?.color }} />{s?.name || '—'}</span>
                      {' · '}{w.staff_id ? stf.get(w.staff_id)?.name : tcal('all_staff')}
                      {' · '}{w.preferred_date ? fmt.dayMed(w.preferred_date) : t('wl_any_day')}
                    </p>
                    <p className="text-xs text-muted">
                      {w.status === 'offered' && w.offer_starts_at && w.offer_expires_at
                        ? <span className="inline-flex items-center gap-1 text-warning"><PaperAirplaneIcon className="h-3.5 w-3.5" aria-hidden="true" />{t('wl_offer_until', { when: fmt.full(w.offer_starts_at), until: fmt.time(w.offer_expires_at) })}</span>
                        : t('wl_since', { when: fmtRelative(w.created_at) })}
                    </p>
                  </div>
                  <Badge tone={TONE[w.status]} dot>{t(`wl_status_${w.status}` as 'wl_status_waiting')}</Badge>
                  {canEdit && (w.status === 'waiting' || w.status === 'offered') && (
                    <Tooltip content={t('wl_remove')}><Button size="icon-sm" variant="ghost" icon={TrashIcon} className="hover:text-danger" aria-label={t('wl_remove')} onClick={() => remove.mutate(w.id)} /></Tooltip>
                  )}
                </li>
              )
            })}
          </ol>
        )}
      </Card>
      {canEdit && <AddModal open={adding} onClose={() => setAdding(false)} services={(services.data?.services || []).filter(s => s.is_active)} staff={(staffQ.data?.staff || []).filter(s => s.is_active)} />}
    </div>
  )
}

export default function WaitlistPage() {
  const { t } = useT(messages)
  return (
    <DashboardLayout title={t('wl_title')}>
      <SchedulingGate feature="appointments">{o => <Waitlist o={o} />}</SchedulingGate>
    </DashboardLayout>
  )
}
