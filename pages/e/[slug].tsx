import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/router'
import axios from 'axios'
import { CalendarDaysIcon, MapPinIcon, TicketIcon, UsersIcon, InformationCircleIcon } from '@heroicons/react/24/outline'
import { Card, Field, Input } from '@/components/ui'
import { AccentButton, AccentLink, PublicLoading, PublicNotice, PublicShell, RetryButton, httpStatus, isPhoneError, ownTicket, usePublicError, usePublicFormat } from '@/components/appointments/PublicShell'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/public/appointments'

interface Data {
  event: {
    title: string; description: string | null; venue: string | null; cover_url: string | null; starts_at: string; ends_at: string | null
    price: number; currency: string; capacity: number | null; seats_left: number | null; open: boolean; past: boolean; payments_ready: boolean
  }
  business: { name: string; logo_url: string | null; brand_color: string; timezone: string }
}

export default function EventPage() {
  const router = useRouter()
  const slug = typeof router.query.slug === 'string' ? router.query.slug : ''
  const { t } = useT(messages)
  const errText = usePublicError()
  const [data, setData] = useState<Data | null>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'not_found' | 'error'>('loading')
  const [form, setForm] = useState({ name: '', phone: '', email: '', website: '' })
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [phoneError, setPhoneError] = useState(false)
  const [already, setAlready] = useState<{ sent: boolean } | null>(null)
  const [mine, setMine] = useState<{ code: string; name: string } | null>(null)
  const url = `/api/public/events/${encodeURIComponent(slug)}`
  const f = usePublicFormat(data?.business.timezone)

  const load = useCallback(() => {
    if (!slug) return
    setState('loading')
    axios.get(url).then(r => { setData(r.data); setState('ready') }).catch(e => setState(httpStatus(e) === 404 ? 'not_found' : 'error'))
  }, [slug, url])
  useEffect(() => { load() }, [load])
  // Registered from this device before: offer the ticket.
  useEffect(() => {
    const code = slug ? ownTicket.get(`event:${slug}`) : null
    if (!code) return
    axios.get(`/api/public/events/ticket/${encodeURIComponent(code)}`)
      .then(r => { if (r.data.ticket.status === 'cancelled') ownTicket.forget(`event:${slug}`); else setMine({ code: r.data.ticket.code, name: r.data.ticket.name }) })
      .catch(e => { if (httpStatus(e) === 404) ownTicket.forget(`event:${slug}`) })
  }, [slug])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setSending(true); setError(null); setPhoneError(false); setAlready(null)
    try {
      const r = await axios.post(url, { name: form.name, phone: form.phone, email: form.email || undefined, website: form.website })
      if (r.data.already) { setAlready({ sent: !!r.data.sent }); setSending(false); return }
      ownTicket.set(`event:${slug}`, r.data.code)
      if (r.data.pay_url) window.location.href = r.data.pay_url
      else router.push(`/e/t/${r.data.code}?new=1`)
    } catch (err) {
      if (isPhoneError(err)) setPhoneError(true)
      else setError(errText(err))
      setSending(false)
      if (httpStatus(err) === 409) load()
    }
  }

  if (state === 'loading' || !router.isReady) return <PublicShell title={t('ev_register_title')} wide><PublicLoading /></PublicShell>
  if (state === 'not_found') return <PublicShell title={t('not_found_title')}><PublicNotice kind="not_found" /></PublicShell>
  if (state === 'error' || !data) return <PublicShell title={t('error_title')}><PublicNotice kind="error" action={<RetryButton onClick={load} />} /></PublicShell>

  const ev = data.event
  const paid = ev.price > 0
  const full = ev.seats_left !== null && ev.seats_left <= 0
  const blocked = ev.past ? t('ev_past') : full ? t('ev_full') : !ev.open ? t('ev_closed') : !ev.payments_ready ? t('ev_payments_off') : null
  const sameDay = ev.ends_at && f.dayKey(ev.ends_at) === f.dayKey(ev.starts_at)
  const when = ev.ends_at ? (sameDay ? `${f.full(ev.starts_at)} – ${f.time(ev.ends_at)}` : `${f.full(ev.starts_at)} – ${f.full(ev.ends_at)}`) : f.full(ev.starts_at)

  return (
    <PublicShell business={data.business} title={ev.title} wide>
      <div className="flex flex-col gap-6">
        {ev.cover_url && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={ev.cover_url} alt="" className="aspect-[21/9] w-full rounded-hero border border-line-soft object-cover shadow-card" />
        )}
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
          <div className="flex min-w-0 flex-col gap-6">
            <h1 className="text-3xl font-bold leading-tight text-ink sm:text-[40px]">{ev.title}</h1>
            <dl className="grid gap-4 sm:grid-cols-2">
              <div className="flex items-start gap-3">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-surface text-[var(--accent)] shadow-card"><CalendarDaysIcon className="h-5 w-5" aria-hidden="true" /></span>
                <div><dt className="text-xs text-muted">{t('ev_when')}</dt><dd className="font-medium text-ink">{when}</dd></div>
              </div>
              {ev.venue && (
                <div className="flex items-start gap-3">
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-surface text-[var(--accent)] shadow-card"><MapPinIcon className="h-5 w-5" aria-hidden="true" /></span>
                  <div><dt className="text-xs text-muted">{t('ev_where')}</dt><dd className="font-medium text-ink"><bdi>{ev.venue}</bdi></dd></div>
                </div>
              )}
            </dl>
            {ev.description && (
              <Card padding="lg" className="rounded-panel">
                <h2 className="mb-3 text-base font-semibold text-ink">{t('ev_about')}</h2>
                <p dir="auto" className="whitespace-pre-line text-start text-[15px] leading-relaxed text-body">{ev.description}</p>
              </Card>
            )}
          </div>
          <aside className="lg:sticky lg:top-6 lg:self-start">
            <Card padding="lg" className="rounded-panel">
              <div className="mb-5 flex items-end justify-between gap-3">
                <div>
                  <p className="text-xs text-muted">{t('ev_price')}</p>
                  <p className="text-2xl font-bold text-ink">{paid ? f.money(ev.price, ev.currency) : t('free')}</p>
                </div>
                {ev.seats_left !== null && !ev.past && (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-surface-3 px-3 py-1 text-xs font-medium text-ink"><UsersIcon className="h-4 w-4" aria-hidden="true" />{t('ev_seats_left', { n: f.number(ev.seats_left) })}</span>
                )}
              </div>
              {mine && (
                <div className="mb-5 flex flex-col gap-3 rounded-2xl bg-surface-2 p-4">
                  <p className="text-sm font-medium text-ink">{t('ev_yours', { name: mine.name })}</p>
                  <AccentLink href={`/e/t/${mine.code}`} className="h-10 px-5 text-sm">{t('ev_open_yours')}</AccentLink>
                </div>
              )}
              {blocked ? (
                <p className="flex items-start gap-2 rounded-xl bg-surface-2 px-4 py-3 text-sm text-body"><InformationCircleIcon className="h-5 w-5 shrink-0 text-muted" aria-hidden="true" />{blocked}</p>
              ) : (
                <form onSubmit={submit} className="flex flex-col gap-4">
                  <h2 className="text-base font-semibold text-ink">{t('ev_register_title')}</h2>
                  <Field label={t('name')} required><Input value={form.name} onChange={e => setForm(v => ({ ...v, name: e.target.value }))} autoComplete="name" maxLength={120} required /></Field>
                  <Field label={t('phone')} hint={t('ev_ticket_note')} error={phoneError ? t('err_invalid_phone') : undefined} required>
                    <Input type="tel" dir="ltr" inputMode="tel" value={form.phone} onChange={e => setForm(v => ({ ...v, phone: e.target.value }))} autoComplete="tel" placeholder="+" required />
                  </Field>
                  <Field label={`${t('email')} (${t('optional')})`}><Input type="email" dir="ltr" value={form.email} onChange={e => setForm(v => ({ ...v, email: e.target.value }))} autoComplete="email" maxLength={200} /></Field>
                  <input type="text" name="website" tabIndex={-1} autoComplete="off" value={form.website} onChange={e => setForm(v => ({ ...v, website: e.target.value }))} className="hidden" aria-hidden="true" />
                  {already && <p role="status" className="rounded-xl bg-surface-2 px-4 py-3 text-sm text-ink">{t(already.sent ? 'ev_already_sent' : 'ev_already')}</p>}
                  {error && <p role="alert" className="rounded-xl bg-danger-bg px-4 py-3 text-sm text-danger">{error}</p>}
                  <AccentButton type="submit" loading={sending} className="w-full"><TicketIcon className="h-5 w-5" aria-hidden="true" />{paid ? t('ev_register_pay', { amount: f.money(ev.price, ev.currency) }) : t('ev_register')}</AccentButton>
                </form>
              )}
            </Card>
          </aside>
        </div>
      </div>
    </PublicShell>
  )
}
