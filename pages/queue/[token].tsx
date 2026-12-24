import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/router'
import axios from 'axios'
import { ChatBubbleLeftRightIcon, ClockIcon, UsersIcon } from '@heroicons/react/24/outline'
import { Card, Field, Input } from '@/components/ui'
import { AccentButton, AccentLink, PublicLoading, PublicNotice, PublicShell, RetryButton, httpStatus, isPhoneError, ownTicket, usePublicError, usePublicFormat } from '@/components/appointments/PublicShell'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/public/appointments'

interface Data {
  line: { name: string; is_open: boolean; welcome_text: string | null; avg_service_min: number }
  business: { name: string; logo_url: string | null; brand_color: string }
  waiting: number; est_wait_min: number
}

export default function QueueJoinPage() {
  const router = useRouter()
  const token = typeof router.query.token === 'string' ? router.query.token : ''
  const { t } = useT(messages)
  const f = usePublicFormat()
  const errText = usePublicError()
  const [data, setData] = useState<Data | null>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'not_found' | 'error'>('loading')
  const [form, setForm] = useState({ name: '', phone: '', website: '' })
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [phoneError, setPhoneError] = useState(false)
  const [already, setAlready] = useState<{ sent: boolean } | null>(null)
  const [mine, setMine] = useState<{ token: string; label: string } | null>(null)
  const url = `/api/public/queue/${encodeURIComponent(token)}`

  const load = useCallback(() => {
    if (!token) return
    setState('loading')
    axios.get(url).then(r => { setData(r.data); setState('ready') }).catch(e => setState(httpStatus(e) === 404 ? 'not_found' : 'error'))
  }, [token, url])
  useEffect(() => { load() }, [load])
  // A number taken on this device that is still in the queue.
  useEffect(() => {
    const own = token ? ownTicket.get(`queue:${token}`) : null
    if (!own) return
    axios.get(`/api/public/queue/ticket/${encodeURIComponent(own)}`)
      .then(r => { if (r.data.expired || !['waiting', 'called'].includes(r.data.ticket.status)) ownTicket.forget(`queue:${token}`); else setMine({ token: own, label: r.data.ticket.label }) })
      .catch(e => { if (httpStatus(e) === 404) ownTicket.forget(`queue:${token}`) })
  }, [token])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setSending(true); setError(null); setPhoneError(false); setAlready(null)
    try {
      const r = await axios.post(url, form)
      if (r.data.already) { setAlready({ sent: !!r.data.sent }); setSending(false); return }
      ownTicket.set(`queue:${token}`, r.data.ticket_token)
      router.push(`/queue/t/${r.data.ticket_token}`)
    } catch (err) {
      if (httpStatus(err) === 409) load()
      if (isPhoneError(err)) setPhoneError(true)
      else setError(errText(err))
      setSending(false)
    }
  }

  if (state === 'loading' || !router.isReady) return <PublicShell title={t('q_take_number')}><PublicLoading /></PublicShell>
  if (state === 'not_found') return <PublicShell title={t('not_found_title')}><PublicNotice kind="not_found" /></PublicShell>
  if (state === 'error' || !data) return <PublicShell title={t('error_title')}><PublicNotice kind="error" action={<RetryButton onClick={load} />} /></PublicShell>

  return (
    <PublicShell business={data.business} title={t('q_take_number')}>
      <div className="mx-auto flex max-w-md flex-col gap-5">
        <div className="text-center">
          <p className="text-[13px] font-medium uppercase tracking-wide text-muted">{t('q_join_title')}</p>
          <h1 className="mt-1 text-2xl font-bold text-ink sm:text-3xl"><bdi>{data.line.name}</bdi></h1>
          {data.line.welcome_text && <p className="mt-2 whitespace-pre-line text-[15px] leading-relaxed text-muted" dir="auto">{data.line.welcome_text}</p>}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Card padding="md" className="flex flex-col items-center gap-1 text-center">
            <UsersIcon className="h-5 w-5 text-[var(--accent)]" aria-hidden="true" />
            <p className="text-2xl font-bold tabular-nums text-ink">{f.number(data.waiting)}</p>
            <p className="text-xs text-muted">{t('q_stat_waiting')}</p>
          </Card>
          <Card padding="md" className="flex flex-col items-center gap-1 text-center">
            <ClockIcon className="h-5 w-5 text-[var(--accent)]" aria-hidden="true" />
            <p className="text-2xl font-bold tabular-nums text-ink">{f.number(data.est_wait_min)}</p>
            <p className="text-xs text-muted">{t('q_stat_wait')}</p>
          </Card>
        </div>
        {mine && (
          <Card padding="md" className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm font-medium text-ink">{t('q_yours', { label: mine.label })}</p>
            <AccentLink href={`/queue/t/${mine.token}`} className="h-10 px-5 text-sm">{t('q_open_yours')}</AccentLink>
          </Card>
        )}
        {!data.line.is_open ? (
          <PublicNotice kind="info" title={t('q_closed_title')} desc={t('q_closed_desc')} />
        ) : (
          <Card padding="lg" className="rounded-panel">
            <form onSubmit={submit} className="flex flex-col gap-4">
              <Field label={t('name')} required><Input value={form.name} onChange={e => setForm(v => ({ ...v, name: e.target.value }))} autoComplete="name" maxLength={120} required /></Field>
              <Field label={t('phone')} hint={t('q_phone_hint')} error={phoneError ? t('err_invalid_phone') : undefined} required>
                <Input type="tel" dir="ltr" inputMode="tel" value={form.phone} onChange={e => setForm(v => ({ ...v, phone: e.target.value }))} autoComplete="tel" placeholder="+" required />
              </Field>
              <input type="text" name="website" tabIndex={-1} autoComplete="off" value={form.website} onChange={e => setForm(v => ({ ...v, website: e.target.value }))} className="hidden" aria-hidden="true" />
              {already && <p role="status" className="rounded-xl bg-surface-2 px-4 py-3 text-sm text-ink">{t(already.sent ? 'q_already_sent' : 'q_already')}</p>}
              {error && <p role="alert" className="rounded-xl bg-danger-bg px-4 py-3 text-sm text-danger">{error}</p>}
              <AccentButton type="submit" loading={sending} className="w-full">{t('q_take_number')}</AccentButton>
              <p className="flex items-start gap-2 text-xs leading-relaxed text-muted">
                <ChatBubbleLeftRightIcon className="h-4 w-4 shrink-0" aria-hidden="true" />{t('q_whatsapp_note')}
              </p>
            </form>
          </Card>
        )}
      </div>
    </PublicShell>
  )
}

