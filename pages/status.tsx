import React, { useEffect, useMemo, useState } from 'react'
import axios from 'axios'
import { useRouter } from 'next/router'
import {
  ArrowPathIcon, BellAlertIcon, CalendarDaysIcon, ChatBubbleLeftRightIcon, CheckCircleIcon, CheckIcon, CircleStackIcon,
  ClockIcon, ComputerDesktopIcon, CpuChipIcon, EnvelopeIcon, ExclamationTriangleIcon,
  LinkIcon, PaperAirplaneIcon, ServerStackIcon, ShieldCheckIcon, Squares2X2Icon, WrenchScrewdriverIcon, XCircleIcon,
} from '@heroicons/react/24/outline'
import { Badge, Button, Card, CardHeader, EmptyState, Field, Input, Skeleton, Textarea, Tooltip } from '@/components/ui'
import type { Tone } from '@/components/ui'
import { cn } from '@/components/ui/utils'
import { MarketingPage, PageHero } from '@/components/marketing/MarketingPage'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/public/status'
import { PageSeo } from '@/components/seo/PageSeo'
import { withSeo } from '@/lib/seo/server'
import { useWhiteLabel } from '@/hooks/useWhiteLabel'
import { SERVICE_STATUSES, parseServiceStatuses } from '@/lib/service-status'
import { apiErrorCode, isValidEmail } from '@/components/marketing/forms'

type Key = keyof typeof messages.en

const SERVICES: { key: 'api' | 'whatsapp' | 'dashboard' | 'campaigns' | 'chatbot' | 'auth' | 'webhooks' | 'storage'; icon: React.ElementType }[] = [
  { key: 'api', icon: ServerStackIcon },
  { key: 'whatsapp', icon: ChatBubbleLeftRightIcon },
  { key: 'dashboard', icon: Squares2X2Icon },
  { key: 'campaigns', icon: PaperAirplaneIcon },
  { key: 'chatbot', icon: CpuChipIcon },
  { key: 'auth', icon: ShieldCheckIcon },
  { key: 'webhooks', icon: LinkIcon },
  { key: 'storage', icon: CircleStackIcon },
]

const STATUS_META: Record<string, { tone: Tone; dot: string }> = {
  operational: { tone: 'success', dot: 'bg-[#22A06B]' },
  degraded: { tone: 'warning', dot: 'bg-[#E08A3C]' },
  outage: { tone: 'danger', dot: 'bg-danger-solid' },
  maintenance: { tone: 'violet', dot: 'bg-violet' },
}

const INCIDENT_STATUS: Record<string, { tone: Tone }> = {
  resolved: { tone: 'success' },
  investigating: { tone: 'danger' },
  identified: { tone: 'warning' },
  monitoring: { tone: 'violet' },
}

/** Calendar day in the visitor's time zone ('YYYY-MM-DD'), the same form as incident_date. */
const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
/** 'YYYY-MM-DD' (a calendar date) → local midnight, so it is never shown as the previous day. */
const localDate = (v: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v || '')
  return m ? new Date(+m[1], +m[2] - 1, +m[3]) : new Date(v)
}
const isOpen = (inc: { status?: string }) => !!inc?.status && inc.status !== 'resolved'

/** Maps an API error `code` to a dictionary key. */
const ERROR_KEYS: Record<string, Key> = {
  missing_fields: 'required',
  invalid_email: 'err_invalid_email',
  too_long: 'err_too_long',
  rate_limited: 'err_rate_limited',
}

export default function StatusPage() {
  const { t, lang, dir, fmtDate, fmtDateTime } = useT(messages)
  const { brandName, isCustomDomain, supportEmail } = useWhiteLabel()
  // On a reseller's domain the message goes to the reseller; without an address nobody would read it.
  const contactForm = !isCustomDomain || !!supportEmail
  const T = (key: Key) => t(key, { name: brandName || 'WABEK' })
  const router = useRouter()
  const subscription = router.query.subscription === 'confirmed' ? 'confirmed' : router.query.subscription === 'invalid' ? 'invalid' : null

  const stopToken = typeof router.query.unsubscribe === 'string' ? router.query.unsubscribe : ''
  const [stopState, setStopState] = useState<'ask' | 'busy' | 'done' | 'invalid' | 'failed'>('ask')
  const [svcStatus, setSvcStatus] = useState<Record<string, string>>({})
  const [since, setSince] = useState<Record<string, string>>({})
  const [incidents, setIncidents] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [checkedAt, setCheckedAt] = useState<Date | null>(null)

  // Subscribe state
  const [subEmail, setSubEmail] = useState('')
  const [subLoading, setSubLoading] = useState(false)
  const [subDone, setSubDone] = useState<false | 'pending' | 'done'>(false)
  const [subError, setSubError] = useState('')

  // Contact form
  const [form, setForm] = useState({ name: '', email: '', subject: '', message: '' })
  const [formLoading, setFormLoading] = useState(false)
  const [formDone, setFormDone] = useState(false)
  const [formError, setFormError] = useState('')

  const load = () => {
    setLoading(true)
    setLoadError(false)
    Promise.all([
      axios.get('/api/admin/service-status'),
      axios.get('/api/status/incidents'),
    ]).then(([s, i]) => {
      setSvcStatus(parseServiceStatuses(s.data?.services))
      setSince(s.data?.since || {})
      setIncidents(i.data.incidents || [])
      setCheckedAt(new Date())
    }).catch(() => setLoadError(true))
      .finally(() => setLoading(false))
  }
  useEffect(() => { load() }, [])

  async function stopMails() {
    setStopState('busy')
    try {
      await axios.post('/api/status/subscribe', {}, { params: { unsubscribe: stopToken } })
      setStopState('done')
    } catch (err) { setStopState(apiErrorCode(err) === 'invalid_link' ? 'invalid' : 'failed') }
  }

  async function subscribe(e: React.FormEvent) {
    e.preventDefault()
    if (!isValidEmail(subEmail)) { setSubError(T('err_invalid_email')); return }
    setSubLoading(true); setSubError('')
    try {
      const r = await axios.post('/api/status/subscribe', {
        type: 'email',
        value: subEmail.trim(),
        lang,
      })
      setSubDone(r.data?.pending ? 'pending' : 'done')
    } catch (err) {
      const key = ERROR_KEYS[apiErrorCode(err) || '']
      setSubError(key ? T(key) : T('sub_failed'))
    }
    setSubLoading(false)
  }

  async function sendContact(e: React.FormEvent) {
    e.preventDefault()
    if (!form.name.trim() || !form.email.trim() || !form.subject.trim() || !form.message.trim()) { setFormError(T('required')); return }
    if (!isValidEmail(form.email)) { setFormError(T('err_invalid_email')); return }
    setFormLoading(true); setFormError('')
    try {
      await axios.post('/api/status/contact', form)
      setFormDone(true)
    } catch (err) {
      const key = ERROR_KEYS[apiErrorCode(err) || '']
      setFormError(key ? T(key) : T('send_failed'))
    }
    setFormLoading(false)
  }

  // Incident titles are written in English by the admin; one that is exactly a
  // service name is shown with that service's translated label.
  const incidentTitle = (title: unknown) => {
    const raw = String(title ?? '')
    const svc = SERVICES.find(sv => messages.en[`svc_${sv.key}`].toLowerCase() === raw.trim().toLowerCase())
    return svc ? T(`svc_${svc.key}`) : raw
  }

  const getStatus = (key: string) => (STATUS_META[svcStatus[key]] ? svcStatus[key] : 'operational')
  // An open (not yet resolved) incident also means "affected", even before the services are updated.
  const openIncidents = incidents.filter(isOpen)
  const allOk = SERVICES.every(s => getStatus(s.key) === 'operational') && openIncidents.length === 0
  const hasOutage = SERVICES.some(s => getStatus(s.key) === 'outage')
  const overall = hasOutage ? 'outage' : !allOk ? 'degraded' : 'operational'
  const overallText = hasOutage ? T('disruption') : !allOk ? T('some') : T('all_ok')
  const OverallIcon = hasOutage ? XCircleIcon : !allOk ? ExclamationTriangleIcon : CheckCircleIcon

  // 90-day strip from the reported incidents (no invented uptime figure).
  const days = useMemo(() => {
    const byDay = new Map<string, any[]>()
    for (const inc of incidents) {
      if (!inc?.incident_date) continue
      const k = String(inc.incident_date).slice(0, 10)
      byDay.set(k, [...(byDay.get(k) || []), inc])
    }
    const today = new Date()
    return Array.from({ length: 90 }, (_, i) => {
      const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - (89 - i))
      const list = byDay.get(dayKey(d)) || []
      return { date: d, incidents: list, open: list.some(isOpen) }
    })
  }, [incidents])

  const ringColor = overall === 'outage' ? 'bg-danger-solid' : overall === 'degraded' ? 'bg-[#E08A3C]' : 'bg-brand-green'

  return (<>
    <PageSeo title={T('title')} description={T('meta_description')} crumbs={[{ name: T('title'), path: '/status' }]} />
    <MarketingPage
      active="/status"
      lang={lang}
      dir={dir}
      hero={
        <PageHero title={T('title')} className="pb-28 sm:pb-32">
          <div className="flex flex-col items-center gap-3" aria-live="polite">
            {loading ? (
              <Skeleton className="h-10 w-72 opacity-30" />
            ) : loadError ? (
              <p className="text-lg font-semibold text-deep-muted">{T('load_error')}</p>
            ) : (
              <p className="inline-flex items-center gap-3 rounded-full border border-white/15 bg-white/[0.06] py-2 pe-5 ps-2 text-lg font-semibold text-deep-ink">
                <span className="relative flex h-8 w-8 items-center justify-center">
                  <span aria-hidden="true" className={cn('absolute inset-0 animate-ping rounded-full opacity-40', ringColor)} />
                  <span className={cn('relative flex h-8 w-8 items-center justify-center rounded-full text-[#04282C]', ringColor)}>
                    <OverallIcon className="h-5 w-5" aria-hidden="true" />
                  </span>
                </span>
                {overallText}
              </p>
            )}
            {checkedAt && (
              <p className="text-xs text-deep-muted">
                {T('updated')}: <time dateTime={checkedAt.toISOString()}>{fmtDateTime(checkedAt)}</time>
              </p>
            )}
          </div>
        </PageHero>
      }
    >
      <div className="relative mx-auto -mt-20 flex max-w-[860px] flex-col gap-6 px-4 pb-20 sm:px-8">
        {/* From the link in an incident e-mail */}
        {stopToken && (
          <Card className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <p role="status" className="text-sm font-semibold text-ink">
              {T(stopState === 'done' ? 'stop_done' : stopState === 'invalid' ? 'stop_invalid' : stopState === 'failed' ? 'stop_failed' : 'stop_ask')}
            </p>
            {stopState !== 'done' && stopState !== 'invalid' && (
              <span className="flex shrink-0 flex-wrap gap-2">
                <Button size="sm" loading={stopState === 'busy'} onClick={stopMails}>{T('stop_yes')}</Button>
                <Button size="sm" variant="secondary" onClick={() => router.replace('/status', undefined, { shallow: true })}>{T('stop_no')}</Button>
              </span>
            )}
          </Card>
        )}

        {/* Services */}
        <Card padding="none">
          <CardHeader
            title={T('current')}
            icon={ComputerDesktopIcon}
            divider
            className="px-5 py-4 sm:px-6"
            action={!loading && !loadError && (
              <Badge tone={allOk ? 'success' : 'warning'} dot>{allOk ? T('all_operational') : T('incidents_detected')}</Badge>
            )}
          />
          {loading ? (
            <ul className="divide-y divide-line-soft" aria-busy="true">
              <li className="sr-only" role="status">{T('loading')}</li>
              {SERVICES.map(({ key, icon: Icon }) => (
                <li key={key} className="flex items-center justify-between gap-4 px-5 py-4 sm:px-6">
                  <span className="flex items-center gap-3">
                    <span className="flex h-9 w-9 items-center justify-center rounded-[10px] bg-chip text-chip-ink" aria-hidden="true"><Icon className="h-[18px] w-[18px]" /></span>
                    <span className="text-sm font-medium text-ink">{T(`svc_${key}`)}</span>
                  </span>
                  <Skeleton className="h-6 w-20" />
                </li>
              ))}
            </ul>
          ) : loadError ? (
            <EmptyState
              size="sm"
              icon={ExclamationTriangleIcon}
              title={T('load_error')}
              action={<Button variant="secondary" size="sm" icon={ArrowPathIcon} onClick={load}>{T('retry')}</Button>}
            />
          ) : (
            <ul className="divide-y divide-line-soft">
              {SERVICES.map(svc => {
                const meta = STATUS_META[getStatus(svc.key)]
                const Icon = svc.icon
                return (
                  <li key={svc.key} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 transition-colors hover:bg-surface-2 sm:px-6">
                    <span className="flex items-center gap-3">
                      <span className="flex h-9 w-9 items-center justify-center rounded-[10px] bg-chip text-chip-ink" aria-hidden="true"><Icon className="h-[18px] w-[18px]" /></span>
                      <span className="text-sm font-medium text-ink">{T(`svc_${svc.key}`)}</span>
                    </span>
                    <span className="flex flex-wrap items-center gap-2.5">
                      {since[svc.key] && <span className="text-xs text-muted">{t('since', { date: fmtDate(since[svc.key]) })}</span>}
                      <Badge tone={meta.tone} dot>{T(`st_${getStatus(svc.key)}` as Key)}</Badge>
                    </span>
                  </li>
                )
              })}
            </ul>
          )}

          {/* 90-day incident strip */}
          {!loading && !loadError && (
            <div className="overflow-x-clip border-t border-line-soft px-5 py-5 sm:px-6">
              <div className="mb-3 flex items-center justify-between text-xs text-muted">
                <span>{T('history')}</span>
                <span className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
                  <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-[#E08A3C]" aria-hidden="true" />{T('resolved_incident')}</span>
                  <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-danger-solid" aria-hidden="true" />{T('ongoing_incident')}</span>
                </span>
              </div>
              <p className="sr-only">{T('history_legend')}</p>
              <div dir="ltr" className="flex h-8 gap-[2px] [&>span]:min-w-0 [&>span]:flex-1">
                {days.map(d => {
                  const label = `${fmtDate(d.date)} · ${d.incidents.length ? d.incidents.map(i => i.title).join(T('list_sep')) : T('no_incident_day')}`
                  return (
                    <Tooltip key={dayKey(d.date)} content={label}>
                      <span
                        tabIndex={d.incidents.length ? 0 : -1}
                        aria-label={label}
                        className={cn('min-w-0 flex-1 rounded-[2px] transition-opacity hover:opacity-70', d.open ? 'bg-danger-solid' : d.incidents.length ? 'bg-[#E08A3C]' : 'bg-brand-teal/70')}
                      />
                    </Tooltip>
                  )
                })}
              </div>
            </div>
          )}
        </Card>

        {/* Past incidents */}
        <Card padding="none" className={cn(loadError && 'hidden')}>
          <CardHeader title={T('past')} icon={ClockIcon} divider className="px-5 py-4 sm:px-6" />
          {loading ? (
            <div className="p-6"><Skeleton lines={3} /></div>
          ) : loadError ? null : incidents.length === 0 ? (
            <EmptyState size="sm" icon={CheckCircleIcon} title={T('no_incidents')} />
          ) : (
            <ul className="divide-y divide-line-soft">
              {incidents.map(inc => {
                const ist = INCIDENT_STATUS[inc.status] || INCIDENT_STATUS.resolved
                return (
                  <li key={inc.id} className="flex items-start justify-between gap-3 px-5 py-4 sm:px-6">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-ink"><bdi>{incidentTitle(inc.title)}</bdi></p>
                      <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                        <span className="inline-flex items-center gap-1"><CalendarDaysIcon className="h-3.5 w-3.5" aria-hidden="true" />{fmtDate(localDate(inc.incident_date))}</span>
                        {inc.duration && <span className="inline-flex items-center gap-1"><ClockIcon className="h-3.5 w-3.5" aria-hidden="true" /><bdi>{inc.duration}</bdi></span>}
                      </p>
                    </div>
                    <Badge tone={ist.tone} className="shrink-0">{T(`inc_${INCIDENT_STATUS[inc.status] ? inc.status : 'resolved'}` as Key)}</Badge>
                  </li>
                )
              })}
            </ul>
          )}
        </Card>

        {/* Subscribe */}
        <Card variant="deep" padding="lg" className="relative overflow-hidden">
          <div aria-hidden="true" className="pointer-events-none absolute -end-20 -top-20 h-64 w-64 rounded-full bg-brand-green/10 blur-3xl" />
          <div className="relative flex flex-col gap-4">
            <div className="flex items-start gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/10 text-brand-green" aria-hidden="true"><BellAlertIcon className="h-5 w-5" /></span>
              <div>
                <h2 className="text-lg font-semibold text-deep-ink">{T('sub_title')}</h2>
                <p className="mt-1 text-sm text-deep-muted">{T('sub_desc')}</p>
              </div>
            </div>
            {subscription && (
              <p role="status" className={cn('inline-flex items-start gap-2 text-sm font-semibold', subscription === 'confirmed' ? 'text-brand-green' : 'text-[#FDA4AF]')}>
                {subscription === 'confirmed' ? <CheckIcon className="h-5 w-5 shrink-0" aria-hidden="true" /> : <ExclamationTriangleIcon className="h-5 w-5 shrink-0" aria-hidden="true" />}
                {T(subscription === 'confirmed' ? 'sub_confirmed' : 'sub_link_invalid')}
              </p>
            )}
            {subDone ? (
              <p role="status" className="inline-flex items-start gap-2 font-semibold text-brand-green">
                <CheckIcon className="h-5 w-5 shrink-0" aria-hidden="true" />{T(subDone === 'pending' ? 'sub_check_inbox' : 'subscribed')}
              </p>
            ) : (
              <form onSubmit={subscribe} noValidate className="flex flex-col gap-3">
                <div className="flex flex-col gap-2 sm:flex-row">
                  <Field label={T('email')} srOnlyLabel className="flex-1">
                    <Input type="email" dir="ltr" value={subEmail} onChange={e => setSubEmail(e.target.value)} placeholder="your@email.com" autoComplete="email" />
                  </Field>
                  <Button type="submit" loading={subLoading} className="shrink-0">{T('subscribe')}</Button>
                </div>
                {subError && <p role="alert" className="text-sm text-[#FDA4AF]">{subError}</p>}
              </form>
            )}
          </div>
        </Card>

        {/* What the statuses mean, and what to do when they are all fine */}
        <Card padding="lg" className="flex flex-col gap-6">
          <section aria-labelledby="read-heading" className="flex flex-col gap-4">
            <h2 id="read-heading" className="text-lg font-semibold text-ink">{T('read_title')}</h2>
            <p className="text-sm leading-relaxed text-body">{T('read_intro')}</p>
            <dl className="grid gap-4 sm:grid-cols-2">
              {SERVICE_STATUSES.map(s => (
                <div key={s} className="flex flex-col items-start gap-1.5">
                  <dt><Badge tone={STATUS_META[s].tone} dot>{T(`st_${s}`)}</Badge></dt>
                  <dd className="text-sm leading-relaxed text-body">{T(`def_${s}`)}</dd>
                </div>
              ))}
            </dl>
          </section>
          <section aria-labelledby="help-heading" className="flex flex-col gap-3 border-t border-line-soft pt-6">
            <h2 id="help-heading" className="text-lg font-semibold text-ink">{T('help_title')}</h2>
            <p className="text-sm leading-relaxed text-body">{T('help_body')}</p>
            <div className="flex flex-wrap gap-2.5 pt-1">
              <Button href={`${lang === 'ar' ? '' : '/en'}/docs/faq/troubleshooting`} variant="secondary" size="sm">{T('help_docs')}</Button>
              <Button href="/support" variant="secondary" size="sm">{T('help_support')}</Button>
            </div>
          </section>
        </Card>

        {/* Contact Form */}
        {contactForm && <Card padding="lg">
          <CardHeader title={T('contact_title')} subtitle={T('contact_desc')} icon={EnvelopeIcon} className="!p-0 [&_p]:whitespace-normal" />
          {formDone ? (
            <div role="status" className="flex flex-col items-center gap-3 py-6 text-center">
              <span className="flex h-14 w-14 items-center justify-center rounded-full bg-success-bg text-success"><CheckCircleIcon className="h-8 w-8" aria-hidden="true" /></span>
              <p className="font-semibold text-ink">{T('sent')}</p>
            </div>
          ) : (
            <form onSubmit={sendContact} noValidate className="mt-5 flex flex-col gap-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label={T('name')} required><Input value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} autoComplete="name" /></Field>
                <Field label={T('email_addr')} required><Input type="email" dir="ltr" value={form.email} onChange={e => setForm(f => ({ ...f, email: e.target.value }))} autoComplete="email" /></Field>
              </div>
              <Field label={T('subject')} required><Input value={form.subject} onChange={e => setForm(f => ({ ...f, subject: e.target.value }))} /></Field>
              <Field label={T('message')} required><Textarea rows={4} placeholder={T('message_ph')} value={form.message} onChange={e => setForm(f => ({ ...f, message: e.target.value }))} /></Field>
              {formError && <p role="alert" className="rounded-btn bg-danger-bg px-3.5 py-2.5 text-sm text-danger">{formError}</p>}
              <Button type="submit" size="lg" loading={formLoading} icon={PaperAirplaneIcon} className="rtl:[&_svg]:-scale-x-100">
                {formLoading ? T('sending') : T('send')}
              </Button>
            </form>
          )}
        </Card>}
      </div>
    </MarketingPage>
  </>)
}

export const getServerSideProps = withSeo()
