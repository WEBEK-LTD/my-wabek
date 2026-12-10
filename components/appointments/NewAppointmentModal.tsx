import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { CalendarDaysIcon } from '@heroicons/react/24/outline'
import { Button, Checkbox, Field, Input, Modal, Select, Spinner, Switch, cn } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/appointments/calendar'
import common from '@/locales/dashboard/appointments/common'
import { useApiErrorText } from './SchedulingGate'
import { dateKeyIn, makeFormatters, money, wallToUtc } from './time'
import type { Service, Staff } from './types'
import { depositFor } from '@/lib/appointments/core'

interface SlotDay { date: string; slots: { start: string; staff_id: string }[] }

/** Free times for a service on one day (dashboard: no minimum-notice rule). */
export function SlotPicker({ serviceId, staffId, date, exclude, value, onChange, tz }: {
  serviceId: string; staffId: string; date: string; exclude?: string; tz: string
  value: { start: string; staff_id: string } | null; onChange: (v: { start: string; staff_id: string }) => void
}) {
  const { t, locale } = useT(messages)
  const fmt = useMemo(() => makeFormatters(locale, tz), [locale, tz])
  const q = useQuery<{ days: SlotDay[] }>(['appt-slots', serviceId, staffId, date, exclude], () =>
    axios.get('/api/appointments/slots', { params: { service_id: serviceId, staff_id: staffId || undefined, date, exclude } }).then(r => r.data),
    { enabled: !!serviceId && !!date, staleTime: 15_000 })
  if (!serviceId) return <p className="text-sm text-muted">{t('choose_service_first')}</p>
  if (q.isLoading) return <p className="flex items-center gap-2 text-sm text-muted"><Spinner className="h-4 w-4" />{t('loading_slots')}</p>
  const slots = q.data?.days?.[0]?.slots || []
  if (!slots.length) return <p className="rounded-xl bg-surface-2 px-3 py-2.5 text-sm text-muted">{t('no_slots')}</p>
  return (
    <div className="grid max-h-48 grid-cols-3 gap-2 overflow-y-auto sm:grid-cols-5" role="listbox" aria-label={t('f_time')}>
      {slots.map(s => {
        const on = value?.start === s.start
        return (
          <button key={s.start} type="button" role="option" aria-selected={on} onClick={() => onChange(s)}
            className={cn('tabular h-10 rounded-btn border text-sm font-medium transition', on ? 'border-transparent bg-brand-gradient text-[#04282C] shadow-glow' : 'border-line bg-surface text-ink hover:border-brand-teal')}>
            {fmt.time(s.start)}
          </button>
        )
      })}
    </div>
  )
}

export function NewAppointmentModal({ open, onClose, services, staff, tz, currency, depositsReady, depositSettings, initial }: {
  open: boolean; onClose: () => void; services: Service[]; staff: Staff[]; tz: string; currency: string; depositsReady: boolean
  depositSettings?: { deposit_type?: string; deposit_value?: number }
  initial?: { date?: string; minutes?: number; staffId?: string } | null
}) {
  const { t, locale } = useT(messages)
  const { t: tc } = useT(common)
  const errText = useApiErrorText()
  const qc = useQueryClient()
  const active = services.filter(s => s.is_active)
  const [serviceId, setServiceId] = useState('')
  const [staffId, setStaffId] = useState('')
  const [date, setDate] = useState(() => dateKeyIn(Date.now(), tz))
  const [slot, setSlot] = useState<{ start: string; staff_id: string } | null>(null)
  const [custom, setCustom] = useState(false)
  const [customTime, setCustomTime] = useState('09:00')
  const [form, setForm] = useState({ name: '', phone: '', email: '', notes: '' })
  const [deposit, setDeposit] = useState(false)
  const [notify, setNotify] = useState(true)

  useEffect(() => {
    if (!open) return
    setServiceId(active.length === 1 ? active[0].id : '')
    setStaffId(initial?.staffId || '')
    setDate(initial?.date || dateKeyIn(Date.now(), tz))
    setSlot(null); setCustom(false); setDeposit(false); setNotify(true)
    setCustomTime(initial?.minutes !== undefined ? `${String(Math.floor(initial.minutes / 60)).padStart(2, '0')}:${String(initial.minutes % 60).padStart(2, '0')}` : '09:00')
    setForm({ name: '', phone: '', email: '', notes: '' })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  useEffect(() => { setSlot(null) }, [serviceId, staffId, date])

  const service = active.find(s => s.id === serviceId)
  const staffChoices = staff.filter(s => s.is_active && (!service || !service.staff_ids.length || service.staff_ids.includes(s.id)))
  const startsAt = custom
    ? (() => { const [h, m] = customTime.split(':').map(Number); return Number.isFinite(h) ? new Date(wallToUtc(date, h * 60 + (m || 0), tz)).toISOString() : '' })()
    : slot?.start || ''
  const phoneOk = form.phone.replace(/[^0-9]/g, '').length >= 7
  const valid = !!service && !!startsAt && form.name.trim().length > 0 && phoneOk && (!custom || !!staffId || staffChoices.length > 0)

  const save = useMutation(() => axios.post('/api/appointments', {
    service_id: serviceId, staff_id: (custom ? staffId || staffChoices[0]?.id : staffId || slot?.staff_id) || null, starts_at: startsAt,
    name: form.name.trim(), phone: form.phone, email: form.email.trim() || undefined, notes: form.notes.trim() || undefined,
    override: custom, request_deposit: deposit, notify,
  }).then(r => r.data), {
    onSuccess: (d: { pay_url?: string | null }) => {
      qc.invalidateQueries('appointments'); qc.invalidateQueries('appointments-overview'); qc.invalidateQueries('appt-slots')
      toast.success(d?.pay_url ? t('booked_pay') : t('booked'))
      onClose()
    },
    onError: (e: unknown) => void toast.error(errText(e, t('save_failed'))),
  })

  const depositAmount = service ? depositFor({ ...depositSettings, deposit_required: true }, service, { force: true }) : null

  return (
    <Modal open={open} onClose={onClose} title={t('new_title')} description={t('new_desc')} icon={CalendarDaysIcon} size="lg"
      footer={<div className="flex w-full flex-wrap justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>{tc('cancel')}</Button>
        <Button onClick={() => save.mutate()} loading={save.isLoading} disabled={!valid}>{t('book')}</Button>
      </div>}>
      {active.length === 0 ? <p className="text-sm text-muted">{t('no_services_yet')}</p> : (
        <form className="flex flex-col gap-4" onSubmit={e => { e.preventDefault(); if (valid) save.mutate() }}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('f_service')} required>
              <Select value={serviceId} onChange={e => setServiceId(e.target.value)} placeholder={t('f_service_ph')}
                options={active.map(s => ({ value: s.id, label: `${s.name} · ${tc('min', { n: s.duration_min })}${s.price > 0 ? ` · ${money(s.price, currency, locale)}` : ''}` }))} />
            </Field>
            <Field label={t('f_staff')}>
              <Select value={staffId} onChange={e => setStaffId(e.target.value)} options={[{ value: '', label: tc('any_staff') }, ...staffChoices.map(s => ({ value: s.id, label: s.name }))]} />
            </Field>
          </div>
          <Field label={t('f_date')} required>
            <Input type="date" value={date} onChange={e => e.target.value && setDate(e.target.value)} dir="ltr" />
          </Field>
          <div className="flex flex-col gap-2">
            <p className="text-sm font-medium text-ink">{t('f_time')}</p>
            {custom
              ? <Input type="time" value={customTime} onChange={e => setCustomTime(e.target.value)} dir="ltr" className="max-w-[160px]" aria-label={t('f_time')} />
              : <SlotPicker serviceId={serviceId} staffId={staffId} date={date} tz={tz} value={slot} onChange={setSlot} />}
            <Checkbox checked={custom} onChange={e => setCustom(e.target.checked)} label={t('f_custom_time')} />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('f_name')} required><Input value={form.name} maxLength={120} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} /></Field>
            <Field label={t('f_phone')} hint={t('f_phone_hint')} required>
              <Input value={form.phone} inputMode="tel" dir="ltr" maxLength={20} onChange={e => setForm(f => ({ ...f, phone: e.target.value }))} />
            </Field>
            <Field label={t('f_email')}><Input type="email" dir="ltr" value={form.email} onChange={e => setForm(f => ({ ...f, email: e.target.value }))} /></Field>
            <Field label={t('f_notes')}><Input value={form.notes} maxLength={500} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} /></Field>
          </div>
          <div className="flex flex-col gap-3 rounded-xl bg-surface-2 p-3">
            <Switch checked={notify} onChange={setNotify} label={t('f_notify')} size="sm" />
            {depositsReady && <Switch checked={deposit} onChange={setDeposit} size="sm" label={t('f_request_deposit', { amount: depositAmount !== null ? money(depositAmount, currency, locale) : '—' })} />}
          </div>
        </form>
      )}
    </Modal>
  )
}
