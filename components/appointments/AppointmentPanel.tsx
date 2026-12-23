import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  ArrowPathIcon, CalendarDaysIcon, ChatBubbleLeftRightIcon, CheckCircleIcon, NoSymbolIcon, PaperAirplaneIcon, XCircleIcon, ClockIcon,
} from '@heroicons/react/24/outline'
import { Badge, Button, ConfirmDialog, Field, Input, Modal, Select, Skeleton, Textarea, cn } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/appointments/calendar'
import common from '@/locales/dashboard/appointments/common'
import { sendErrorText } from '@/lib/send-error-text'
import { RISK_TONE, STATUS_TONE, useApiErrorText, useNotSentText, type Notified } from './SchedulingGate'
import { SlotPicker } from './NewAppointmentModal'
import { dateKeyIn, makeFormatters, money } from './time'
import type { Appt, Service, Staff } from './types'

interface Detail {
  appointment: Appt
  risk: { score: number; level: 'low' | 'medium' | 'high'; reasons: string[]; history: { completed: number; noShows: number; lateCancels: number; unconfirmedReminders: number } } | null
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2.5">
      <dt className="shrink-0 text-sm text-muted">{label}</dt>
      <dd className="min-w-0 text-end text-sm font-medium text-ink">{children}</dd>
    </div>
  )
}

/** Appointment details + actions (confirm, complete, no-show, reschedule, cancel). */
export function AppointmentPanel({ id, onClose, services, staff, tz, canEdit }: {
  id: string | null; onClose: () => void; services: Map<string, Service>; staff: Staff[]; tz: string; canEdit: boolean
}) {
  const { t, locale, lang } = useT(messages)
  const { t: tc } = useT(common)
  const errText = useApiErrorText()
  const notSent = useNotSentText()
  const qc = useQueryClient()
  const fmt = useMemo(() => makeFormatters(locale, tz), [locale, tz])
  const q = useQuery<Detail>(['appointment', id], () => axios.get(`/api/appointments/${id}`).then(r => r.data), { enabled: !!id })
  const a = q.data?.appointment
  const [notes, setNotes] = useState('')
  const [confirmCancel, setConfirmCancel] = useState(false)
  const [moving, setMoving] = useState(false)
  const [moveDate, setMoveDate] = useState('')
  const [moveStaff, setMoveStaff] = useState('')
  const [moveSlot, setMoveSlot] = useState<{ start: string; staff_id: string } | null>(null)
  useEffect(() => { setNotes(a?.notes || '') }, [a?.id, a?.notes])
  useEffect(() => { setMoving(false); setConfirmCancel(false) }, [a?.id])

  const act = useMutation((body: Record<string, unknown>) => axios.patch(`/api/appointments/${id}`, body).then(r => r.data), {
    onSuccess: (d: { notified?: Notified }, body) => {
      qc.invalidateQueries('appointments'); qc.invalidateQueries(['appointment', id]); qc.invalidateQueries('appointments-overview')
      toast.success(body.action === 'notes' ? t('notes_saved') : body.action === 'resend' ? t('resent') : t('updated'))
      const failed = notSent(d.notified)
      if (failed) toast.error(failed, { duration: 9000 })
      if (body.action === 'reschedule') setMoving(false)
      if (body.action === 'cancel') setConfirmCancel(false)
    },
    onError: (e: unknown) => void toast.error(errText(e, t('save_failed'))),
  })

  const svc = a?.service_id ? services.get(a.service_id) : undefined
  const st = a?.staff_id ? staff.find(s => s.id === a.staff_id) : undefined
  const active = a && ['pending', 'confirmed', 'pending_payment'].includes(a.status)
  const refundDue = !!a && a.status === 'cancelled' && a.deposit_status === 'paid'
  // Who may take it: the present person first, unless they no longer do this.
  const movers = svc ? staff.filter(s => s.is_active && (!svc.staff_ids.length || svc.staff_ids.includes(s.id))) : []
  const past = a ? Date.parse(a.starts_at) < Date.now() : false

  return (
    <>
      <Modal open={!!id} onClose={onClose} title={t('details')} icon={CalendarDaysIcon} size="lg">
        {q.isError && !a ? <LoadError onRetry={() => q.refetch()} title={t('load_failed')} size="sm" /> : !a ? <Skeleton lines={8} /> : (
          <div className="flex flex-col gap-5">
            <div className="flex flex-wrap items-start justify-between gap-3 rounded-2xl bg-surface-2 p-4">
              <div className="min-w-0">
                <p className="truncate text-lg font-semibold text-ink" dir="auto">{a.customer_name || `+${a.customer_phone}`}</p>
                {a.customer_phone && <p className="tabular text-sm text-muted" dir="ltr">+{a.customer_phone}</p>}
                {a.customer_email && <p className="truncate text-sm text-muted" dir="ltr">{a.customer_email}</p>}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={STATUS_TONE[a.status]} dot>{tc(`status_${a.status}` as 'status_confirmed')}</Badge>
                {a.contact_id && <Button size="sm" variant="secondary" icon={ChatBubbleLeftRightIcon} href={`/dashboard/chat?contact=${a.contact_id}`}>{t('open_chat')}</Button>}
              </div>
            </div>

            <dl className="divide-y divide-line-soft">
              <Row label={t('when')}><span className="tabular">{fmt.full(a.starts_at)} – {fmt.time(a.ends_at)}</span></Row>
              <Row label={t('service')}>
                <span className="inline-flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-full" style={{ background: svc?.color }} />{svc?.name || '—'}</span>
              </Row>
              <Row label={t('staff')}>{st?.name || '—'}</Row>
              <Row label={t('price')}>{a.price > 0 ? money(a.price, a.currency, locale) : tc('free')}</Row>
              <Row label={t('deposit')}>
                {a.deposit_status === 'none' ? t('deposit_none') : (
                  <span className="inline-flex items-center gap-2">
                    {money(a.deposit_amount, a.currency, locale)}
                    <Badge size="sm" tone={refundDue ? 'danger' : a.deposit_status === 'paid' ? 'success' : a.deposit_status === 'pending' ? 'warning' : 'neutral'}>
                      {t(refundDue ? 'refund_due' : `deposit_${a.deposit_status}` as 'deposit_paid')}
                    </Badge>
                  </span>
                )}
              </Row>
              <Row label={t('source')}>{tc(`source_${a.source}` as 'source_dashboard')}</Row>
              <Row label={t('customer')}>
                <span className={cn('inline-flex items-center gap-1.5', a.customer_confirmed_at ? 'text-success' : 'text-muted')}>
                  {a.customer_confirmed_at ? <CheckCircleIcon className="h-4 w-4" aria-hidden="true" /> : <ClockIcon className="h-4 w-4" aria-hidden="true" />}
                  {a.customer_confirmed_at ? t('confirmed_by_customer') : t('not_confirmed')}
                </span>
              </Row>
            </dl>

            {refundDue && (
              <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-danger/30 bg-danger-bg/50 p-4">
                <p className="min-w-0 flex-1 basis-56 text-sm text-ink">{t('refund_hint')}</p>
                {canEdit && <Button size="sm" variant="secondary" loading={act.isLoading} onClick={() => act.mutate({ action: 'refunded' })}>{t('a_refunded')}</Button>}
              </div>
            )}
            {active && !past && a.reminder_error && (
              <p className="rounded-2xl border border-warning/30 bg-warning-bg px-4 py-3 text-sm text-ink">
                {t('reminder_failed', { reason: sendErrorText(a.reminder_error, lang) })}
                {a.reminder_retry_at && <> {t('reminder_retry', { time: fmt.time(a.reminder_retry_at) })}</>}
              </p>
            )}

            {q.data?.risk && (
              <div className={cn('rounded-2xl border p-4', q.data.risk.level === 'high' ? 'border-danger/30 bg-danger-bg/50' : 'border-line-soft')}>
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-ink">{t('risk')}</p>
                  <Badge tone={RISK_TONE[q.data.risk.level]}>{tc(`risk_${q.data.risk.level}` as 'risk_low')} · {t('risk_score', { n: q.data.risk.score })}</Badge>
                </div>
                <div className="mb-2 h-1.5 overflow-hidden rounded-full bg-track" aria-hidden="true">
                  <div className={cn('h-full rounded-full', q.data.risk.level === 'high' ? 'bg-danger' : q.data.risk.level === 'medium' ? 'bg-warning' : 'bg-success')} style={{ width: `${q.data.risk.score}%` }} />
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {q.data.risk.reasons.map(r => <Badge key={r} size="sm" tone="neutral">{t(`reason_${r}` as 'reason_new_customer')}</Badge>)}
                </div>
                <p className="mt-2 text-xs text-muted">{t('history')}: {t('history_line', { done: q.data.risk.history.completed, missed: q.data.risk.history.noShows })}</p>
              </div>
            )}

            <Field label={t('notes')}>
              <Textarea rows={2} value={notes} maxLength={2000} placeholder={t('notes_ph')} onChange={e => setNotes(e.target.value)} disabled={!canEdit} />
            </Field>
            {canEdit && notes !== (a.notes || '') && (
              <Button size="sm" variant="secondary" className="self-start" loading={act.isLoading} onClick={() => act.mutate({ action: 'notes', notes })}>{t('save_notes')}</Button>
            )}

            {canEdit && moving && svc && (
              <div className="flex flex-col gap-3 rounded-2xl border border-brand-teal/40 p-4">
                <p className="text-sm font-semibold text-ink">{t('reschedule_title')}</p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label={t('f_date')}><Input type="date" dir="ltr" value={moveDate} onChange={e => { if (e.target.value) { setMoveDate(e.target.value); setMoveSlot(null) } }} /></Field>
                  <Field label={t('f_staff')}>
                    <Select value={moveStaff} onChange={e => { setMoveStaff(e.target.value); setMoveSlot(null) }}
                      options={movers.map(s => ({ value: s.id, label: s.name }))} />
                  </Field>
                </div>
                <SlotPicker serviceId={svc.id} staffId={moveStaff} date={moveDate} exclude={a.id} tz={tz} value={moveSlot} onChange={setMoveSlot} />
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" disabled={!moveSlot} loading={act.isLoading} onClick={() => moveSlot && act.mutate({ action: 'reschedule', starts_at: moveSlot.start, staff_id: moveSlot.staff_id })}>{t('reschedule_save')}</Button>
                  <Button size="sm" variant="secondary" onClick={() => setMoving(false)}>{tc('cancel')}</Button>
                </div>
              </div>
            )}

            {canEdit && (
              <div className="flex flex-wrap gap-2 border-t border-line-soft pt-4">
                {(a.status === 'pending' || a.status === 'pending_payment') && <Button size="sm" icon={CheckCircleIcon} loading={act.isLoading} onClick={() => act.mutate({ action: 'confirm' })}>{t('a_confirm')}</Button>}
                {active && past && <Button size="sm" icon={CheckCircleIcon} onClick={() => act.mutate({ action: 'complete' })}>{t('a_complete')}</Button>}
                {active && past && <Button size="sm" variant="secondary" icon={NoSymbolIcon} onClick={() => act.mutate({ action: 'no_show' })}>{t('a_no_show')}</Button>}
                {active && !moving && svc && <Button size="sm" variant="secondary" icon={ArrowPathIcon} onClick={() => { setMoving(true); setMoveDate(dateKeyIn(Date.parse(a.starts_at), tz)); setMoveStaff(movers.some(s => s.id === a.staff_id) ? a.staff_id! : movers[0]?.id || ''); setMoveSlot(null) }}>{t('a_reschedule')}</Button>}
                {active && !past && <Button size="sm" variant="ghost" icon={PaperAirplaneIcon} onClick={() => act.mutate({ action: 'resend' })}>{t('a_resend')}</Button>}
                {(a.status === 'completed' || a.status === 'no_show') && <Button size="sm" variant="secondary" icon={a.status === 'completed' ? NoSymbolIcon : CheckCircleIcon} onClick={() => act.mutate({ action: a.status === 'completed' ? 'no_show' : 'complete' })}>{t(a.status === 'completed' ? 'a_no_show' : 'a_complete')}</Button>}
                {active && <Button size="sm" variant="danger-soft" icon={XCircleIcon} className="ms-auto" onClick={() => setConfirmCancel(true)}>{t('a_cancel')}</Button>}
              </div>
            )}
          </div>
        )}
      </Modal>
      <ConfirmDialog destructive open={confirmCancel} onClose={() => setConfirmCancel(false)} onConfirm={() => act.mutate({ action: 'cancel' })}
        title={t('cancel_title')} description={t('cancel_desc')} confirmLabel={t('cancel_confirm')} cancelLabel={t('keep')} loading={act.isLoading} />
    </>
  )
}
