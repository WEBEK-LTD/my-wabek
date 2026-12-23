import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { CalendarDaysIcon } from '@heroicons/react/24/outline'
import { Button, Checkbox, Field, Input, Modal, Select, Spinner, Switch, cn } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/appointments/calendar'
import common from '@/locales/dashboard/appointments/common'
import { useApiErrorText, useNotSentText, type Notified } from './SchedulingGate'
import { dateKeyIn, hhmm, makeFormatters, money, wallToUtc } from './time'
import type { Service, Staff } from './types'
import { depositFor, parseHHMM } from '@/lib/appointments/core'
import { LinkToCopy } from './LinkToCopy'

interface SlotDay { date: string; slots: { start: string; staff_id: string }[] }

interface SlotQuery { serviceId: string; staffId: string; date: string; exclude?: string }
function useSlots({ serviceId, staffId, date, exclude }: SlotQuery) {
  return useQuery<{ days: SlotDay[] }>(['appt-slots', serviceId, staffId, date, exclude], () =>
    axios.get('/api/appointments/slots', { params: { service_id: serviceId, staff_id: staffId || undefined, date, exclude } }).then(r => r.data),
    { enabled: !!serviceId && !!date, staleTime: 15_000 })
}

/** Free times for a service on one day (dashboard: no minimum-notice rule). */
export function SlotPicker({ value, onChange, tz, ...ask }: SlotQuery & {
  tz: string; value: { start: string; staff_id: string } | null; onChange: (v: { start: string; staff_id: string }) => void
}) {
  const { t, locale } = useT(messages)
  const fmt = useMemo(() => makeFormatters(locale, tz), [locale, tz])
  const q = useSlots(ask)
  if (!ask.serviceId) return <p className="text-sm text-muted">{t('choose_service_first')}</p>
  if (q.isLoading) return <p className="flex items-center gap-2 text-sm text-muted"><Spinner className="h-4 w-4" />{t('loading_slots')}</p>
  if (!q.data) {
    return (
      <p role="alert" className="flex flex-wrap items-center gap-2 rounded-xl bg-danger-bg px-3 py-2.5 text-sm text-danger">
        {t('slots_failed')}<button type="button" className="font-semibold underline" onClick={() => q.refetch()}>{t('try_again')}</button>
      </p>
    )
  }
  const slots = q.data.days?.[0]?.slots || []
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
  const notSent = useNotSentText()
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
  // The hour that was clicked in the calendar, until the user chooses a time.
  const [wanted, setWanted] = useState<{ date: string; minutes: number } | null>(null)
  const [wantedTaken, setWantedTaken] = useState(false)
  const [phoneError, setPhoneError] = useState('')
  const [done, setDone] = useState<{ warning: string | null; payUrl: string | null; manageUrl: string | null } | null>(null)

  useEffect(() => {
    if (!open) return
    setServiceId(active.length === 1 ? active[0].id : '')
    setStaffId(initial?.staffId || '')
    setDate(initial?.date || dateKeyIn(Date.now(), tz))
    setSlot(null); setCustom(false); setDeposit(false); setNotify(true)
    setCustomTime(initial?.minutes !== undefined ? hhmm(initial.minutes) : '09:00')
    setWanted(initial?.date && initial.minutes !== undefined ? { date: initial.date, minutes: initial.minutes } : null)
    setWantedTaken(false); setPhoneError(''); setDone(null)
    setForm({ name: '', phone: '', email: '', notes: '' })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  useEffect(() => {
    setSlot(null)
    if (wantedTaken) { setWantedTaken(false); setCustom(false) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serviceId, staffId, date])

  const service = active.find(s => s.id === serviceId)
  const staffChoices = staff.filter(s => s.is_active && (!service || !service.staff_ids.length || service.staff_ids.includes(s.id)))
  // Somebody who does not do this service is not kept in secret.
  const hidden = !!staffId && !!service && !staffChoices.some(s => s.id === staffId)
  useEffect(() => { if (hidden) setStaffId('') }, [hidden])
  const customMinutes = parseHHMM(customTime)
  const startsAt = custom ? (customMinutes === null ? '' : new Date(wallToUtc(date, customMinutes, tz)).toISOString()) : slot?.start || ''

  // The clicked hour: chosen when it is free, otherwise entered as a custom time.
  const slots = useSlots({ serviceId: open && !hidden ? serviceId : '', staffId, date })
  const free = slots.data?.days
  useEffect(() => {
    if (!open || !wanted || !free || custom || slot || wanted.date !== date) return
    const at = wallToUtc(wanted.date, wanted.minutes, tz)
    const match = free[0]?.slots.find(s => Date.parse(s.start) === at)
    if (match) setSlot(match)
    else { setCustomTime(hhmm(wanted.minutes)); setCustom(true); setWantedTaken(true) }
  }, [open, wanted, free, custom, slot, date, tz])
  const phoneOk = form.phone.replace(/[^0-9]/g, '').length >= 7
  const valid = !!service && !!startsAt && form.name.trim().length > 0 && phoneOk && (!custom || !!staffId || staffChoices.length > 0)

  const depositAmount = service ? depositFor({ ...depositSettings, deposit_required: true }, service, { force: true }) : null
  const save = useMutation(() => axios.post('/api/appointments', {
    service_id: serviceId, staff_id: staffId || (custom ? null : slot?.staff_id) || null, starts_at: startsAt,
    name: form.name.trim(), phone: form.phone, email: form.email.trim() || undefined, notes: form.notes.trim() || undefined,
    override: custom, request_deposit: deposit && !!depositAmount, notify,
  }).then(r => r.data), {
    onSuccess: (d: { pay_url?: string | null; notified?: Notified; appointment?: { manage_url?: string } }) => {
      qc.invalidateQueries('appointments'); qc.invalidateQueries('appointments-overview'); qc.invalidateQueries('appt-slots')
      // Nothing reached the customer: the links stay on the screen to pass on by hand.
      const warning = notSent(d?.notified)
      if (warning || (d?.pay_url && !d.notified)) { setDone({ warning, payUrl: d.pay_url || null, manageUrl: d.appointment?.manage_url || null }); return }
      toast.success(d?.pay_url ? t('booked_pay') : t('booked'))
      onClose()
    },
    onError: (e: unknown) => {
      const code = (e as { response?: { data?: { code?: string } } })?.response?.data?.code
      if (code === 'invalid_phone') setPhoneError(errText(e))
      else toast.error(errText(e, t('save_failed')))
      if (code === 'slot_taken') qc.invalidateQueries('appt-slots')
    },
  })

  if (done) {
    return (
      <Modal open={open} onClose={onClose} title={t('done_title')} icon={CalendarDaysIcon} size="lg"
        footer={<div className="flex w-full justify-end"><Button onClick={onClose}>{tc('close')}</Button></div>}>
        <div className="flex flex-col gap-4">
          {done.warning && <p role="alert" className="rounded-xl bg-warning-bg px-3 py-2.5 text-sm text-ink">{done.warning}</p>}
          {done.payUrl && <LinkToCopy label={t('done_pay')} url={done.payUrl} />}
          {done.manageUrl && <LinkToCopy label={t('done_link')} url={done.manageUrl} />}
        </div>
      </Modal>
    )
  }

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
            <Input type="date" value={date} onChange={e => { if (e.target.value) { setDate(e.target.value); setWanted(null) } }} dir="ltr" />
          </Field>
          <div className="flex flex-col gap-2">
            <p className="text-sm font-medium text-ink">{t('f_time')}</p>
            {custom
              ? <Input type="time" value={customTime} onChange={e => { setCustomTime(e.target.value); setWanted(null); setWantedTaken(false) }} dir="ltr" className="max-w-[160px]" aria-label={t('f_time')} />
              : <SlotPicker serviceId={serviceId} staffId={staffId} date={date} tz={tz} value={slot} onChange={v => { setSlot(v); setWanted(null) }} />}
            {custom && wantedTaken && <p className="text-xs text-warning">{t('time_not_free', { time: customTime })}</p>}
            <Checkbox checked={custom} onChange={e => { setCustom(e.target.checked); setWanted(null); setWantedTaken(false) }} label={t('f_custom_time')} />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('f_name')} required><Input value={form.name} maxLength={120} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} /></Field>
            <Field label={t('f_phone')} hint={t('f_phone_hint')} error={phoneError || undefined} required>
              <Input value={form.phone} inputMode="tel" dir="ltr" maxLength={20} onChange={e => { setPhoneError(''); setForm(f => ({ ...f, phone: e.target.value })) }} />
            </Field>
            <Field label={t('f_email')}><Input type="email" dir="ltr" value={form.email} onChange={e => setForm(f => ({ ...f, email: e.target.value }))} /></Field>
            <Field label={t('f_notes')}><Input value={form.notes} maxLength={500} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} /></Field>
          </div>
          <div className="flex flex-col gap-3 rounded-xl bg-surface-2 p-3">
            <Switch checked={notify} onChange={setNotify} label={t('f_notify')} size="sm" />
            {depositsReady && <Switch checked={deposit && !!depositAmount} disabled={!!service && !depositAmount} onChange={setDeposit} size="sm" label={t('f_request_deposit', { amount: depositAmount !== null ? money(depositAmount, currency, locale) : '—' })} />}
            {depositsReady && !!service && !depositAmount && <p className="text-xs text-muted">{t('deposit_no_amount')} <Link href="/dashboard/appointments/settings#deposits" className="font-medium text-link hover:text-link-hover">{t('deposit_set_amount')}</Link></p>}
          </div>
        </form>
      )}
    </Modal>
  )
}
