import { useCallback, useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/router'
import axios from 'axios'
import { CalendarDaysIcon, CheckCircleIcon, ClockIcon, CreditCardIcon, UserIcon, ArrowPathIcon, XMarkIcon } from '@heroicons/react/24/outline'
import { Badge, Button, Card, ConfirmDialog, Spinner, cn } from '@/components/ui'
import type { Tone } from '@/components/ui'
import {
  AccentButton, AccentLink, PublicLoading, PublicNotice, PublicShell, RetryButton, SlotPicker, addDaysKey, httpStatus,
  usePublicError, usePublicFormat, type PublicDaySlots,
} from '@/components/appointments/PublicShell'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/public/appointments'

interface Business { name: string; logo_url: string | null; brand_color: string; timezone: string; currency: string; slug: string | null; address: string | null }
interface Appt {
  status: 'pending_payment' | 'pending' | 'confirmed' | 'completed' | 'cancelled' | 'no_show'
  starts_at: string; ends_at: string; customer_name: string | null
  service: { id: string; name: string; duration_min: number; price: number } | null
  staff_name: string | null; staff_id: string | null
  deposit_amount: number; deposit_status: string; currency: string; pay_url: string | null; hold_expires_at: string | null
  can_cancel: boolean; can_reschedule: boolean
}
interface Data { business: Business; appointment: Appt; days?: PublicDaySlots[] }

const TONE: Record<Appt['status'], Tone> = { pending_payment: 'warning', pending: 'warning', confirmed: 'success', completed: 'brand', cancelled: 'neutral', no_show: 'danger' }

export default function ManageAppointmentPage() {
  const router = useRouter()
  const token = typeof router.query.token === 'string' ? router.query.token : ''
  const isNew = router.query.new === '1'
  const paidReturn = router.query.paid === '1'
  const sent = router.query.sent === '1'
  const { t } = useT(messages)
  const errText = usePublicError()

  const [data, setData] = useState<Data | null>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'not_found' | 'error'>('loading')
  const [checking, setChecking] = useState(false)
  const [banner, setBanner] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null)
  const url = `/api/public/booking/manage/${encodeURIComponent(token)}`

  const load = useCallback(async () => {
    if (!token) return
    setState('loading')
    try {
      if (paidReturn) {
        setChecking(true)
        const r = await axios.post(url, { action: 'check_payment' })
        setData(r.data)
      } else {
        const r = await axios.get(url)
        setData(r.data)
      }
      setState('ready')
    } catch (e) {
      setState(httpStatus(e) === 404 ? 'not_found' : 'error')
    } finally {
      setChecking(false)
    }
  }, [token, url, paidReturn])
  useEffect(() => { if (router.isReady) load() }, [router.isReady, load])

  const b = data?.business
  const a = data?.appointment
  const tz = b?.timezone || 'UTC'
  const f = usePublicFormat(tz)
  const today = useMemo(() => f.dayKey(Date.now()), [f])

  // Reschedule
  const [moving, setMoving] = useState(false)
  const [weekStart, setWeekStart] = useState<string | null>(null)
  const [days, setDays] = useState<PublicDaySlots[]>([])
  const [slotsLoading, setSlotsLoading] = useState(false)
  const [slotsError, setSlotsError] = useState(false)
  const [selectedDay, setSelectedDay] = useState<string | null>(null)
  const [slot, setSlot] = useState<{ start: string; staff_id: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirmCancel, setConfirmCancel] = useState(false)

  const loadSlots = useCallback((from: string) => {
    setSlotsLoading(true); setSlotsError(false)
    axios.get(url, { params: { slots_date: from } })
      .then(r => {
        const list: PublicDaySlots[] = r.data.days || []
        setDays(list)
        setSelectedDay(list.find(d => d.slots.length)?.date || list[0]?.date || null)
      })
      .catch(() => { setDays([]); setSlotsError(true) })
      .finally(() => setSlotsLoading(false))
  }, [url])

  useEffect(() => { if (moving) { setSlot(null); loadSlots(weekStart || today) } }, [moving, weekStart, today, loadSlots])

  const act = async (body: Record<string, unknown>, success: string) => {
    setBusy(true); setBanner(null)
    try {
      const r = await axios.post(url, body)
      setData(r.data); setMoving(false); setConfirmCancel(false)
      setBanner({ tone: 'success', text: success })
    } catch (e) {
      setBanner({ tone: 'danger', text: errText(e) })
      if (httpStatus(e) === 409 && moving) loadSlots(weekStart || today)
      setConfirmCancel(false)
    } finally {
      setBusy(false)
    }
  }

  if (state === 'loading' || !router.isReady) {
    return (
      <PublicShell title={t('appt_title')}>
        {checking ? <div className="flex flex-col items-center gap-3 py-24 text-muted"><Spinner className="h-7 w-7" /><p>{t('checking_payment')}</p></div> : <PublicLoading />}
      </PublicShell>
    )
  }
  if (state === 'not_found') return <PublicShell title={t('not_found_title')}><PublicNotice kind="not_found" /></PublicShell>
  if (state === 'error' || !a || !b) return <PublicShell title={t('error_title')}><PublicNotice kind="error" action={<RetryButton onClick={load} />} /></PublicShell>

  const active = ['pending', 'confirmed', 'pending_payment'].includes(a.status)
  const paidNow = paidReturn && a.deposit_status === 'paid'
  const money = (n: number) => f.money(n, a.currency || b.currency)

  return (
    <PublicShell business={b} title={t('appt_title')}>
      <div className="flex flex-col gap-5">
        {(isNew || paidNow) && a.status !== 'cancelled' && (
          <div className="flex items-start gap-3 rounded-panel border border-success/25 bg-success-bg p-5">
            <CheckCircleIcon className="h-7 w-7 shrink-0 text-success" aria-hidden="true" />
            <div>
              <p className="text-base font-semibold text-ink">{paidNow ? t('paid_title') : t('booked_title')}</p>
              <p className="text-sm text-body">{paidNow ? t('paid_desc') : a.can_reschedule || a.can_cancel ? t(sent ? 'booked_desc' : 'booked_desc_plain') : t(sent ? 'booked_desc_fixed' : 'booked_desc_fixed_plain')}</p>
            </div>
          </div>
        )}
        {banner && (
          <p role={banner.tone === 'danger' ? 'alert' : 'status'} className={cn('rounded-xl px-4 py-3 text-sm', banner.tone === 'success' ? 'bg-success-bg text-success' : 'bg-danger-bg text-danger')}>{banner.text}</p>
        )}

        <Card padding="none" className="overflow-hidden rounded-panel">
          <div className="h-1.5 bg-[var(--accent)]" aria-hidden="true" />
          <div className="flex flex-col gap-5 p-5 sm:p-7">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-[13px] font-medium text-muted">{t('appt_title')}</p>
                <h1 className="text-2xl font-bold leading-tight text-ink">{a.service?.name || b.name}</h1>
              </div>
              <Badge tone={TONE[a.status]} dot>{t(`status_${a.status}` as 'status_confirmed')}</Badge>
            </div>
            <dl className="grid gap-4 sm:grid-cols-2">
              <div className="flex items-start gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-surface-3 text-ink"><CalendarDaysIcon className="h-5 w-5" aria-hidden="true" /></span>
                <div><dt className="sr-only">{t('step_time')}</dt><dd className="font-semibold text-ink">{f.day(a.starts_at)}</dd><dd className="text-sm text-muted tabular-nums">{f.time(a.starts_at)} – {f.time(a.ends_at)}</dd></div>
              </div>
              {(a.staff_name || a.service) && (
                <div className="flex items-start gap-3">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-surface-3 text-ink">{a.staff_name ? <UserIcon className="h-5 w-5" aria-hidden="true" /> : <ClockIcon className="h-5 w-5" aria-hidden="true" />}</span>
                  <div>
                    {a.staff_name && <dd className="font-semibold text-ink">{t('with_staff', { name: a.staff_name })}</dd>}
                    {a.service && <dd className="text-sm text-muted">{t('min', { n: a.service.duration_min })}{a.service.price > 0 ? ` · ${money(a.service.price)}` : ''}</dd>}
                  </div>
                </div>
              )}
            </dl>
            {a.deposit_amount > 0 && a.deposit_status !== 'none' && (
              <div className={cn('flex flex-wrap items-center justify-between gap-3 rounded-2xl p-4', a.deposit_status === 'paid' ? 'bg-success-bg' : 'bg-warning-bg')}>
                <div className="flex items-center gap-3">
                  <CreditCardIcon className={cn('h-6 w-6', a.deposit_status === 'paid' ? 'text-success' : 'text-warning')} aria-hidden="true" />
                  <div>
                    <p className="text-sm font-semibold text-ink">{a.deposit_status === 'paid' ? t('deposit_paid', { amount: money(a.deposit_amount) }) : t('deposit_due', { amount: money(a.deposit_amount) })}</p>
                    {a.pay_url && a.hold_expires_at && <p className="text-xs text-body">{t('hold_until', { time: f.time(a.hold_expires_at) })}</p>}
                  </div>
                </div>
                {a.pay_url && <AccentLink href={a.pay_url} className="h-10 px-5 text-sm">{t('pay_deposit')}</AccentLink>}
              </div>
            )}
            {active && (a.can_reschedule || a.can_cancel) && !moving && (
              <div className="flex flex-wrap gap-2 border-t border-line-soft pt-5">
                {a.can_reschedule && <Button variant="secondary" icon={ArrowPathIcon} onClick={() => { setMoving(true); setBanner(null) }}>{t('reschedule')}</Button>}
                {a.can_cancel && <Button variant="danger-soft" icon={XMarkIcon} onClick={() => setConfirmCancel(true)}>{t('cancel_appt')}</Button>}
              </div>
            )}
            {active && !a.can_reschedule && !a.can_cancel && (
              <p className="border-t border-line-soft pt-5 text-sm text-muted">{t('contact_business', { business: b.name })}</p>
            )}
          </div>
        </Card>

        {moving && (
          <Card padding="lg" className="rounded-panel">
            <div className="mb-4 flex items-center justify-between gap-3">
              <h2 className="text-base font-semibold text-ink">{t('pick_new_time')}</h2>
              <Button variant="ghost" size="sm" onClick={() => setMoving(false)}>{t('back')}</Button>
            </div>
            {slotsError ? <PublicNotice kind="error" action={<RetryButton onClick={() => loadSlots(weekStart || today)} />} /> : <SlotPicker
              days={days} loading={slotsLoading} selectedDay={selectedDay} onSelectDay={d => { setSelectedDay(d); setSlot(null) }}
              selected={slot?.start || null} onSelect={setSlot} canPrev={(weekStart || today) > today}
              onPrev={() => setWeekStart(p => { const n = addDaysKey(p || today, -7); return n < today ? today : n })}
              onNext={() => setWeekStart(p => addDaysKey(p || today, 7))} tz={tz}
            />}
            {slot && (
              <AccentButton className="mt-5 w-full sm:w-auto" loading={busy} onClick={() => act({ action: 'reschedule', starts_at: slot.start, staff_id: slot.staff_id }, t('rescheduled_done'))}>
                {t('confirm_new_time', { time: `${f.keyLong(selectedDay || f.dayKey(slot.start))} ${f.time(slot.start)}` })}
              </AccentButton>
            )}
          </Card>
        )}

        {b.slug && (
          <a href={`/book/${b.slug}`} className="self-center text-sm font-medium text-link underline-offset-4 hover:text-link-hover hover:underline">{t('book_again')}</a>
        )}
      </div>

      <ConfirmDialog
        destructive open={confirmCancel} onClose={() => setConfirmCancel(false)} loading={busy}
        onConfirm={() => act({ action: 'cancel' }, t('cancelled_done'))}
        title={t('cancel_title')} description={t('cancel_desc')} confirmLabel={t('cancel_appt')} cancelLabel={t('keep')}
      />
    </PublicShell>
  )
}
