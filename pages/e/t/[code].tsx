import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/router'
import axios from 'axios'
import { CalendarDaysIcon, CheckBadgeIcon, CheckCircleIcon, ClockIcon, MapPinIcon, XCircleIcon } from '@heroicons/react/24/outline'
import { Badge, Card, Spinner, cn } from '@/components/ui'
import { QrCode } from '@/components/appointments/QrCode'
import { AccentLink, PublicLoading, PublicNotice, PublicShell, RetryButton, httpStatus, ownTicket, usePublicFormat } from '@/components/appointments/PublicShell'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/public/appointments'

interface Data {
  ticket: { code: string; name: string; status: 'pending_payment' | 'registered' | 'checked_in' | 'cancelled'; checked_in_at: string | null; sent: boolean }
  pay_url: string | null
  event: { title: string; venue: string | null; starts_at: string; ends_at: string | null; cover_url: string | null; slug: string }
  business: { name: string; logo_url: string | null; brand_color: string; timezone: string }
}

export default function EventTicketPage() {
  const router = useRouter()
  const code = typeof router.query.code === 'string' ? router.query.code : ''
  const isNew = router.query.new === '1'
  const paidReturn = router.query.paid === '1'
  const { t } = useT(messages)
  const [data, setData] = useState<Data | null>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'not_found' | 'error'>('loading')
  const [origin, setOrigin] = useState('')
  useEffect(() => { setOrigin(window.location.origin) }, [])
  const f = usePublicFormat(data?.business.timezone)

  const load = useCallback(() => {
    if (!code) return
    setState('loading')
    axios.get(`/api/public/events/ticket/${encodeURIComponent(code)}`, { params: paidReturn ? { check: 1 } : {} })
      .then(r => {
        setData(r.data); setState('ready')
        if (isNew || paidReturn) ownTicket.set(`event:${r.data.event.slug}`, r.data.ticket.code)
      })
      .catch(e => setState(httpStatus(e) === 404 ? 'not_found' : 'error'))
  }, [code, isNew, paidReturn])
  useEffect(() => { if (router.isReady) load() }, [router.isReady, load])

  if (state === 'loading' || !router.isReady) {
    return <PublicShell title={t('t_title')}>{paidReturn ? <div className="flex flex-col items-center gap-3 py-24 text-muted"><Spinner className="h-7 w-7" /><p>{t('checking_payment')}</p></div> : <PublicLoading />}</PublicShell>
  }
  if (state === 'not_found') return <PublicShell title={t('not_found_title')}><PublicNotice kind="not_found" /></PublicShell>
  if (state === 'error' || !data) return <PublicShell title={t('error_title')}><PublicNotice kind="error" action={<RetryButton onClick={load} />} /></PublicShell>

  const { ticket, event } = data
  const valid = ticket.status === 'registered' || ticket.status === 'checked_in'

  return (
    <PublicShell business={data.business} title={`${t('t_title')} · ${event.title}`}>
      <div className="mx-auto flex max-w-md flex-col gap-5">
        {(isNew || paidReturn) && valid && (
          <div className="flex items-start gap-3 rounded-panel border border-success/25 bg-success-bg p-4">
            <CheckCircleIcon className="h-6 w-6 shrink-0 text-success" aria-hidden="true" />
            <p className="text-sm text-body">{t(ticket.sent ? 't_new' : 't_new_plain')}</p>
          </div>
        )}
        <Card padding="none" className="overflow-hidden rounded-hero">
          <div className="bg-[var(--accent)] px-6 py-5 text-[var(--on-accent)]">
            <p className="text-[13px] font-medium uppercase tracking-[0.14em] opacity-85">{t('t_title')}</p>
            <h1 className="mt-1 text-xl font-bold leading-snug text-inherit">{event.title}</h1>
          </div>
          <div className="flex flex-col items-center gap-4 px-6 py-7">
            {valid && origin ? (
              <div className={cn('rounded-2xl border border-line-soft p-3 shadow-card', ticket.status === 'checked_in' && 'opacity-60')}>
                <QrCode value={`${origin}/e/t/${ticket.code}`} size={220} label={t('t_show_qr')} />
              </div>
            ) : (
              <span className="flex h-20 w-20 items-center justify-center rounded-2xl bg-surface-3 text-muted">
                {ticket.status === 'cancelled' ? <XCircleIcon className="h-10 w-10" aria-hidden="true" /> : <ClockIcon className="h-10 w-10" aria-hidden="true" />}
              </span>
            )}
            {ticket.status === 'registered' && <Badge tone="success" dot>{t('t_registered')}</Badge>}
            {ticket.status === 'checked_in' && <Badge tone="brand" icon={CheckBadgeIcon}>{t('t_checked_in')}{ticket.checked_in_at ? ` · ${f.time(ticket.checked_in_at)}` : ''}</Badge>}
            {ticket.status === 'pending_payment' && <><Badge tone="warning" dot>{t('t_pending')}</Badge><p className="text-center text-sm text-muted">{t('t_pending_desc')}</p>{data.pay_url && <AccentLink href={data.pay_url} className="w-full">{t('t_pay')}</AccentLink>}</>}
            {ticket.status === 'cancelled' && <><Badge tone="neutral">{t('t_cancelled')}</Badge><p className="text-center text-sm text-muted">{t('t_cancelled_desc')}</p></>}
            {valid && <p className="text-center text-sm text-muted">{t('t_show_qr')}</p>}
          </div>
          <div className="relative border-t-2 border-dashed border-line px-6 py-5">
            <span aria-hidden="true" className="absolute -top-3 start-[-12px] h-6 w-6 rounded-full bg-canvas" />
            <span aria-hidden="true" className="absolute -top-3 end-[-12px] h-6 w-6 rounded-full bg-canvas" />
            <dl className="flex flex-col gap-3 text-sm">
              <div className="flex items-center justify-between gap-3"><dt className="text-muted">{t('name')}</dt><dd className="font-semibold text-ink">{ticket.name}</dd></div>
              <div className="flex items-center justify-between gap-3"><dt className="text-muted">{t('t_code')}</dt><dd className="font-mono font-semibold tracking-wider text-ink" dir="ltr">{ticket.code}</dd></div>
              <div className="flex items-start gap-2 text-ink"><CalendarDaysIcon className="h-5 w-5 shrink-0 text-muted" aria-hidden="true" /><dd>{f.full(event.starts_at)}</dd></div>
              {event.venue && <div className="flex items-start gap-2 text-ink"><MapPinIcon className="h-5 w-5 shrink-0 text-muted" aria-hidden="true" /><dd><bdi>{event.venue}</bdi></dd></div>}
            </dl>
          </div>
        </Card>
        <a href={`/e/${event.slug}`} className="self-center text-sm font-medium text-link underline-offset-4 hover:text-link-hover hover:underline">{t('t_view_event')}</a>
      </div>
    </PublicShell>
  )
}
