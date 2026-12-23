import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/router'
import axios from 'axios'
import { CheckCircleIcon, ClockIcon, CreditCardIcon, UserIcon, CalendarDaysIcon, QueueListIcon } from '@heroicons/react/24/outline'
import { Badge, Button, Card, EmptyState, Field, Input, Textarea, cn } from '@/components/ui'
import {
  AccentButton, AccentLink, PublicLoading, PublicNotice, PublicShell, RetryButton, SlotPicker, addDaysKey, httpStatus, isPhoneError,
  usePublicError, usePublicFormat, type PublicDaySlots,
} from '@/components/appointments/PublicShell'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/public/appointments'

interface Business { name: string; logo_url: string | null; brand_color: string; intro: string | null; address: string | null; timezone: string; currency: string; slug: string; waitlist_enabled: boolean }
interface Service { id: string; name: string; description: string | null; duration_min: number; price: number; color: string; staff_ids: string[]; deposit: number }
interface Staff { id: string; name: string; color: string }
interface Info { business: Business; services: Service[]; staff: Staff[] }

function StepTitle({ n, title, done, action }: { n: number; title: string; done?: boolean; action?: React.ReactNode }) {
  return (
    <div className="mb-4 flex items-center justify-between gap-3">
      <div className="flex items-center gap-3">
        <span className={cn('flex h-8 w-8 items-center justify-center rounded-full text-sm font-bold', done ? 'bg-[var(--accent)] text-[var(--on-accent)]' : 'bg-surface-3 text-ink')}>
          {done ? <CheckCircleIcon className="h-5 w-5" aria-hidden="true" /> : n}
        </span>
        <h2 className="text-base font-semibold text-ink">{title}</h2>
      </div>
      {action}
    </div>
  )
}

export default function BookingPage() {
  const router = useRouter()
  const slug = typeof router.query.slug === 'string' ? router.query.slug : ''
  const { t } = useT(messages)
  const errText = usePublicError()

  const [info, setInfo] = useState<Info | null>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'not_found' | 'error'>('loading')
  const load = useCallback(() => {
    if (!slug) return
    setState('loading')
    axios.get(`/api/public/booking/${encodeURIComponent(slug)}`)
      .then(r => { setInfo(r.data); setState('ready') })
      .catch(e => setState(httpStatus(e) === 404 ? 'not_found' : 'error'))
  }, [slug])
  useEffect(() => { load() }, [load])

  const tz = info?.business.timezone || 'UTC'
  const f = usePublicFormat(tz)
  const today = useMemo(() => f.dayKey(Date.now()), [f])

  const [serviceId, setServiceId] = useState<string | null>(null)
  const [staffId, setStaffId] = useState<string>('')
  const [weekStart, setWeekStart] = useState<string | null>(null)
  const [days, setDays] = useState<PublicDaySlots[]>([])
  const [slotsLoading, setSlotsLoading] = useState(false)
  const [slotsError, setSlotsError] = useState(false)
  const [selectedDay, setSelectedDay] = useState<string | null>(null)
  const [slot, setSlot] = useState<{ start: string; staff_id: string } | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const service = info?.services.find(s => s.id === serviceId) || null
  const serviceStaff = (info?.staff || []).filter(s => service?.staff_ids.includes(s.id))

  const loadSlots = useCallback((from: string, keepDay?: string | null) => {
    if (!serviceId || !slug) return
    setSlotsLoading(true); setSlotsError(false)
    axios.get(`/api/public/booking/${encodeURIComponent(slug)}/slots`, { params: { service_id: serviceId, date: from, days: 7, ...(staffId ? { staff_id: staffId } : {}) } })
      .then(r => {
        const list: PublicDaySlots[] = r.data.days || []
        setDays(list)
        const keep = keepDay && list.find(d => d.date === keepDay && d.slots.length)
        setSelectedDay(keep ? keepDay! : (list.find(d => d.slots.length)?.date || list[0]?.date || null))
      })
      .catch(() => { setDays([]); setSlotsError(true) })
      .finally(() => setSlotsLoading(false))
  }, [serviceId, slug, staffId])

  useEffect(() => {
    if (!serviceId) return
    const start = weekStart || today
    setSlot(null)
    loadSlots(start)
  }, [serviceId, staffId, weekStart, today, loadSlots])

  // Details form
  const [form, setForm] = useState({ name: '', phone: '', email: '', notes: '', website: '' })
  const [submitting, setSubmitting] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [phoneError, setPhoneError] = useState(false)
  const [payment, setPayment] = useState<{ url: string; token: string; minutes: number; sent: boolean } | null>(null)
  const formRef = useRef<HTMLDivElement>(null)

  useEffect(() => { if (slot) formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }, [slot])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!service || !slot) return
    setSubmitting(true); setFormError(null); setPhoneError(false)
    try {
      const r = await axios.post(`/api/public/booking/${encodeURIComponent(slug)}/book`, {
        service_id: service.id, staff_id: slot.staff_id, starts_at: slot.start,
        name: form.name, phone: form.phone, email: form.email || undefined, notes: form.notes || undefined, website: form.website,
      })
      if (r.data.pay_url) {
        setPayment({ url: r.data.pay_url, token: r.data.token, minutes: r.data.hold_minutes, sent: !!r.data.sent })
      }
      else router.push(`/book/manage/${r.data.token}?new=1${r.data.sent ? '&sent=1' : ''}`)
    } catch (err) {
      const code = (err as { response?: { data?: { code?: string } } })?.response?.data?.code
      if (code === 'slot_taken' || code === 'too_soon' || code === 'outside_hours') {
        setNotice(errText(err)); setSlot(null); loadSlots(weekStart || today, selectedDay)
      } else {
        if (isPhoneError(err)) setPhoneError(true)
        else setFormError(errText(err))
      }
    } finally {
      setSubmitting(false)
    }
  }

  // Waitlist
  const [wl, setWl] = useState({ name: '', phone: '', date: '', website: '' })
  const [wlState, setWlState] = useState<'idle' | 'sending' | 'done'>('idle')
  const [wlError, setWlError] = useState<string | null>(null)
  const [wlPhoneError, setWlPhoneError] = useState(false)
  // Every service has its own waitlist.
  useEffect(() => { setWlState('idle'); setWlError(null); setWlPhoneError(false) }, [serviceId])
  const joinWaitlist = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!service) return
    setWlState('sending'); setWlError(null); setWlPhoneError(false)
    try {
      await axios.post(`/api/public/booking/${encodeURIComponent(slug)}/waitlist`, { service_id: service.id, staff_id: staffId || undefined, name: wl.name, phone: wl.phone, preferred_date: wl.date || undefined, website: wl.website })
      setWlState('done')
    } catch (err) {
      if (isPhoneError(err)) setWlPhoneError(true)
      else setWlError(errText(err))
      setWlState('idle')
    }
  }

  const business = info?.business
  const title = t('book_title')

  if (state === 'loading' || !router.isReady) return <PublicShell title={title} wide><PublicLoading /></PublicShell>
  if (state === 'not_found') return <PublicShell title={t('not_found_title')}><PublicNotice kind="not_found" /></PublicShell>
  if (state === 'error' || !info || !business) return <PublicShell title={t('error_title')}><PublicNotice kind="error" action={<RetryButton onClick={load} />} /></PublicShell>

  const priceText = (s: Service) => (s.price > 0 ? f.money(s.price, business.currency) : t('free'))
  const weekEmpty = !slotsLoading && !slotsError && days.length > 0 && days.every(d => d.slots.length === 0)
  const showWaitlist = !!service && business.waitlist_enabled && weekEmpty

  if (payment && service && slot) {
    return (
      <PublicShell business={business} title={t('pay_title')}>
        <Card padding="lg" className="mx-auto flex max-w-lg flex-col items-center gap-4 py-10 text-center">
          <span className="flex h-16 w-16 items-center justify-center rounded-2xl bg-[var(--accent)] text-[var(--on-accent)] shadow-card">
            <CreditCardIcon className="h-8 w-8" aria-hidden="true" />
          </span>
          <h1 className="text-xl font-bold text-ink">{t('pay_title')}</h1>
          <p className="text-[15px] font-medium text-ink">{service.name} · {f.full(slot.start)}</p>
          <p className="max-w-sm text-sm leading-relaxed text-muted">{t(payment.sent ? 'pay_desc' : 'pay_desc_plain', { minutes: payment.minutes, amount: f.money(service.deposit, business.currency) })}</p>
          <AccentLink href={payment.url} className="mt-2 w-full sm:w-auto">{t('pay_button')}</AccentLink>
          <a href={`/book/manage/${payment.token}`} className="text-sm text-muted underline-offset-4 hover:text-ink hover:underline">{t('appt_title')}</a>
        </Card>
      </PublicShell>
    )
  }

  return (
    <PublicShell business={business} title={title} wide>
      <div className="mb-8 flex flex-col gap-2">
        <h1 className="text-2xl font-bold leading-tight text-ink sm:text-[32px]">{t('book_title')}</h1>
        {business.intro && <p dir="auto" className="max-w-2xl whitespace-pre-line text-start text-[15px] leading-relaxed text-muted">{business.intro}</p>}
        {business.address && <p className="text-sm text-muted">📍 <span dir="auto">{business.address}</span></p>}
      </div>

      {info.services.length === 0 ? (
        <EmptyState variant="card" icon={CalendarDaysIcon} title={t('no_services_title')} description={t('no_services_desc')} />
      ) : (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
          <div className="flex min-w-0 flex-col gap-6">
            {/* 1 — Service */}
            <Card padding="lg" className="rounded-panel">
              <StepTitle n={1} title={service ? t('step_service') : t('choose_service')} done={!!service}
                action={service ? <Button variant="ghost" size="sm" onClick={() => { setServiceId(null); setSlot(null); setStaffId(''); setWeekStart(null) }}>{t('change')}</Button> : undefined} />
              {service ? (
                <div className="flex items-start gap-3 rounded-2xl bg-surface-2 p-4">
                  <span className="mt-1 h-3 w-3 shrink-0 rounded-full" style={{ background: service.color }} aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-ink">{service.name}</p>
                    <p className="text-sm text-muted">{t('min', { n: service.duration_min })} · {priceText(service)}</p>
                  </div>
                </div>
              ) : (
                <ul className="grid gap-3 sm:grid-cols-2">
                  {info.services.map(s => (
                    <li key={s.id}>
                      <button type="button" onClick={() => { setServiceId(s.id); setNotice(null) }}
                        className="group flex h-full w-full flex-col gap-2 rounded-2xl border border-line bg-surface p-4 text-start transition hover:-translate-y-0.5 hover:border-[var(--accent)] hover:shadow-card-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)]">
                        <span className="flex items-center gap-2">
                          <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: s.color }} aria-hidden="true" />
                          <span className="font-semibold text-ink">{s.name}</span>
                        </span>
                        {s.description && <span dir="auto" className="line-clamp-2 text-start text-sm leading-relaxed text-muted">{s.description}</span>}
                        <span className="mt-auto flex flex-wrap items-center gap-2 pt-1">
                          <Badge size="sm" icon={ClockIcon}>{t('min', { n: s.duration_min })}</Badge>
                          <span className="text-sm font-semibold text-ink">{priceText(s)}</span>
                        </span>
                        {s.deposit > 0 && <span className="text-xs text-muted">{t('deposit_note', { amount: f.money(s.deposit, business.currency) })}</span>}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            {/* 2 — Staff + time */}
            {service && (
              <Card padding="lg" className="rounded-panel">
                <StepTitle n={2} title={t('step_time')} done={!!slot} />
                {serviceStaff.length > 1 && (
                  <div className="mb-5">
                    <p className="mb-2 text-sm font-medium text-ink">{t('choose_staff')}</p>
                    <div className="flex flex-wrap gap-2">
                      {[{ id: '', name: t('any_staff'), color: '' }, ...serviceStaff].map(s => {
                        const active = staffId === s.id
                        return (
                          <button key={s.id || 'any'} type="button" onClick={() => setStaffId(s.id)} aria-pressed={active}
                            className={cn('inline-flex h-10 items-center gap-2 rounded-full border px-4 text-sm font-medium transition',
                              active ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--on-accent)]' : 'border-line bg-surface text-ink hover:border-line-strong')}>
                            {s.color ? <span className="h-2.5 w-2.5 rounded-full" style={{ background: s.color }} aria-hidden="true" /> : <UserIcon className="h-4 w-4" aria-hidden="true" />}
                            {s.name}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                )}
                {notice && <p role="alert" className="mb-4 rounded-xl bg-warning-bg px-4 py-3 text-sm text-warning">{notice}</p>}
                {slotsError ? (
                  <PublicNotice kind="error" action={<RetryButton onClick={() => loadSlots(weekStart || today)} />} />
                ) : (
                  <SlotPicker
                    days={days} loading={slotsLoading} selectedDay={selectedDay} onSelectDay={d => { setSelectedDay(d); setSlot(null) }}
                    selected={slot?.start || null} onSelect={s => { setSlot(s); setNotice(null) }}
                    canPrev={(weekStart || today) > today}
                    onPrev={() => setWeekStart(prev => { const p = addDaysKey(prev || today, -7); return p < today ? today : p })}
                    onNext={() => setWeekStart(prev => addDaysKey(prev || today, 7))}
                    tz={tz}
                  />
                )}
                {showWaitlist && (
                  <div className="mt-6 rounded-2xl border border-line bg-surface-2 p-5">
                    {wlState === 'done' ? (
                      <div className="flex items-start gap-3">
                        <CheckCircleIcon className="h-6 w-6 shrink-0 text-success" aria-hidden="true" />
                        <div>
                          <p className="font-semibold text-ink">{t('waitlist_done_title')}</p>
                          <p className="text-sm text-muted">{t('waitlist_done_desc')}</p>
                        </div>
                      </div>
                    ) : (
                      <form onSubmit={joinWaitlist} className="flex flex-col gap-4">
                        <div className="flex items-start gap-3">
                          <QueueListIcon className="h-6 w-6 shrink-0 text-[var(--accent)]" aria-hidden="true" />
                          <div>
                            <p className="font-semibold text-ink">{t('waitlist_title')}</p>
                            <p className="text-sm text-muted">{t('waitlist_desc')}</p>
                          </div>
                        </div>
                        <div className="grid gap-3 sm:grid-cols-2">
                          <Field label={t('name')} required><Input value={wl.name} onChange={e => setWl(v => ({ ...v, name: e.target.value }))} autoComplete="name" maxLength={120} required /></Field>
                          <Field label={t('phone')} error={wlPhoneError ? t('err_invalid_phone') : undefined} required><Input type="tel" dir="ltr" inputMode="tel" value={wl.phone} onChange={e => setWl(v => ({ ...v, phone: e.target.value }))} autoComplete="tel" placeholder="+" required /></Field>
                          <Field label={`${t('preferred_date')} (${t('optional')})`}><Input type="date" min={today} value={wl.date} onChange={e => setWl(v => ({ ...v, date: e.target.value }))} /></Field>
                        </div>
                        <input type="text" name="website" tabIndex={-1} autoComplete="off" value={wl.website} onChange={e => setWl(v => ({ ...v, website: e.target.value }))} className="hidden" aria-hidden="true" />
                        {wlError && <p role="alert" className="text-sm text-danger">{wlError}</p>}
                        <div><AccentButton type="submit" loading={wlState === 'sending'}>{t('join_waitlist')}</AccentButton></div>
                      </form>
                    )}
                  </div>
                )}
              </Card>
            )}

            {/* 3 — Details */}
            {service && slot && (
              <div ref={formRef} className="scroll-mt-6">
                <Card padding="lg" className="rounded-panel">
                  <StepTitle n={3} title={t('your_details')} />
                  <form onSubmit={submit} className="flex flex-col gap-4">
                    <div className="grid gap-4 sm:grid-cols-2">
                      <Field label={t('name')} required><Input value={form.name} onChange={e => setForm(v => ({ ...v, name: e.target.value }))} autoComplete="name" maxLength={120} required /></Field>
                      <Field label={t('phone')} hint={t('phone_hint')} error={phoneError ? t('err_invalid_phone') : undefined} required>
                        <Input type="tel" dir="ltr" inputMode="tel" value={form.phone} onChange={e => setForm(v => ({ ...v, phone: e.target.value }))} autoComplete="tel" placeholder="+" required />
                      </Field>
                      <Field label={`${t('email')} (${t('optional')})`}><Input type="email" dir="ltr" value={form.email} onChange={e => setForm(v => ({ ...v, email: e.target.value }))} autoComplete="email" maxLength={200} /></Field>
                    </div>
                    <Field label={`${t('notes')} (${t('optional')})`}><Textarea rows={3} maxLength={1000} value={form.notes} onChange={e => setForm(v => ({ ...v, notes: e.target.value }))} /></Field>
                    <input type="text" name="website" tabIndex={-1} autoComplete="off" value={form.website} onChange={e => setForm(v => ({ ...v, website: e.target.value }))} className="hidden" aria-hidden="true" />
                    {formError && <p role="alert" className="rounded-xl bg-danger-bg px-4 py-3 text-sm text-danger">{formError}</p>}
                    <AccentButton type="submit" loading={submitting} className="w-full sm:w-auto sm:self-start">{t('book_now')}</AccentButton>
                  </form>
                </Card>
              </div>
            )}
          </div>

          {/* Summary */}
          <aside className="lg:sticky lg:top-6 lg:self-start">
            <Card padding="lg" className="rounded-panel">
              <h2 className="mb-4 text-sm font-semibold uppercase tracking-wide text-muted">{t('summary')}</h2>
              <dl className="flex flex-col gap-3 text-sm">
                <div className="flex items-start gap-3">
                  <CalendarDaysIcon className="mt-0.5 h-5 w-5 shrink-0 text-muted" aria-hidden="true" />
                  <div><dt className="sr-only">{t('step_service')}</dt><dd className="font-medium text-ink">{service ? service.name : <span className="text-muted">{t('choose_service')}</span>}</dd>
                    {service && <dd className="text-muted">{t('min', { n: service.duration_min })} · {priceText(service)}</dd>}</div>
                </div>
                <div className="flex items-start gap-3">
                  <ClockIcon className="mt-0.5 h-5 w-5 shrink-0 text-muted" aria-hidden="true" />
                  <div><dt className="sr-only">{t('step_time')}</dt><dd className={slot ? 'font-medium text-ink' : 'text-muted'}>{slot ? f.full(slot.start) : t('pick_time')}</dd>
                    {slot && info.staff.find(s => s.id === slot.staff_id) && <dd className="text-muted">{t('with_staff', { name: info.staff.find(s => s.id === slot.staff_id)!.name })}</dd>}</div>
                </div>
                {service && service.deposit > 0 && (
                  <div className="flex items-start gap-3">
                    <CreditCardIcon className="mt-0.5 h-5 w-5 shrink-0 text-muted" aria-hidden="true" />
                    <dd className="text-muted">{t('deposit_note', { amount: f.money(service.deposit, business.currency) })}</dd>
                  </div>
                )}
              </dl>
            </Card>
          </aside>
        </div>
      )}
    </PublicShell>
  )
}
