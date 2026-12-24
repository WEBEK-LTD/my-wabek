// Courier route page (secret link, no account): today's stops, navigation,
// call / WhatsApp, status updates, proof of delivery, cash, live location.
import { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/router'
import axios from 'axios'
import {
  ArrowPathIcon, BanknotesIcon, CameraIcon, ChatBubbleOvalLeftEllipsisIcon, CheckCircleIcon, KeyIcon, MapPinIcon, PencilIcon, PhoneIcon, SignalIcon,
} from '@heroicons/react/24/outline'
import { Badge, Button, Card, Input, ProgressBar, Select, Textarea, cn } from '@/components/ui'
import { PublicLoading, PublicNotice, PublicShell, AccentButton, usePublicFormat, useRecordLang } from '@/components/appointments/PublicShell'
import { SignaturePad, fileToDataUrl, type Strokes } from '@/components/delivery/SignaturePad'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/public/delivery'

type Status = 'unassigned' | 'assigned' | 'picked_up' | 'on_the_way' | 'delivered' | 'failed' | 'cancelled'
interface Stop {
  id: string; status: Status; order_ref: string | null; sequence: number; carried?: boolean
  customer_name: string | null; customer_phone: string | null; address_text: string | null; city: string | null; notes: string | null
  currency: string; cod_amount: number; cash_collected: number | null
  has_photo: boolean; has_signature: boolean; otp_sent_at: string | null; otp_verified_at: string | null; otp_locked: boolean
  links: { navigate: string | null; call: string | null; whatsapp: string | null }
}
interface Cash { due: number; collected: number; currency: string | null }
interface Route {
  courier: { name: string; language: string }; store: string; date: string; timezone: string
  proof: { require_photo: boolean; require_signature: boolean; require_otp: boolean }
  jobs: Stop[]; cash: Cash & { currencies: Cash[] }
}
const REASONS = ['no_answer', 'not_home', 'wrong_address', 'refused', 'rescheduled', 'no_cash', 'damaged', 'other'] as const
const STATUS_TONE: Record<Status, 'neutral' | 'brand' | 'success' | 'warning' | 'violet' | 'danger' | 'info'> = {
  unassigned: 'neutral', assigned: 'info', picked_up: 'violet', on_the_way: 'brand', delivered: 'success', failed: 'danger', cancelled: 'neutral',
}

function useApi(base: string) {
  return useCallback((path: string, body?: unknown) => (body === undefined ? axios.get(base + path) : axios.post(base + path, body)).then(r => r.data), [base])
}

function StopCard({ stop, n, proof, call, onChanged, onError }: {
  stop: Stop; n: number; proof: Route['proof']; call: (path: string, body?: unknown) => Promise<{ job: Stop }>
  onChanged: (s: Stop) => void; onError: (e: unknown) => void
}) {
  const { t } = useT(messages)
  const f = usePublicFormat()
  const [mode, setMode] = useState<'none' | 'deliver' | 'fail'>('none')
  const [busy, setBusy] = useState<string | null>(null)
  const [cash, setCash] = useState(stop.cod_amount ? String(stop.cod_amount) : '')
  const [code, setCode] = useState('')
  const [sig, setSig] = useState<Strokes>([])
  const [reason, setReason] = useState<string>('no_answer')
  const [note, setNote] = useState('')
  const [info, setInfo] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  // The order was paid or changed while the page was open.
  useEffect(() => { setCash(stop.cod_amount ? String(stop.cod_amount) : '') }, [stop.cod_amount])
  const open = ['assigned', 'picked_up', 'on_the_way'].includes(stop.status)
  const pos = () => new Promise<{ lat?: number; lng?: number }>(res => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) return res({})
    navigator.geolocation.getCurrentPosition(p => res({ lat: p.coords.latitude, lng: p.coords.longitude }), () => res({}), { timeout: 4000, maximumAge: 60_000 })
  })
  const act = async (key: string, body: Record<string, unknown>, after?: () => void) => {
    setBusy(key); setInfo(null)
    try { const r = await call(`/jobs/${stop.id}`, body); onChanged(r.job); after?.() } catch (e) { onError(e) } finally { setBusy(null) }
  }
  const status = async (to: Status, extra: Record<string, unknown> = {}) => act(to, { action: 'status', status: to, ...(await pos()), ...extra }, () => setMode('none'))

  return (
    <Card padding="none" className={cn('overflow-hidden', !open && 'opacity-80')}>
      <div className="flex items-start gap-3 p-4">
        <span className={cn('tabular flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-bold', stop.status === 'delivered' ? 'bg-success-bg text-success' : stop.status === 'failed' ? 'bg-danger-bg text-danger' : 'bg-[var(--accent)] text-[var(--on-accent)]')}>
          {stop.status === 'delivered' ? <CheckCircleIcon className="h-5 w-5" aria-hidden="true" /> : f.number(n)}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-[15px] font-semibold text-ink" dir="auto">{stop.customer_name || t('order', { ref: stop.order_ref || '' })}</p>
            <Badge size="sm" tone={STATUS_TONE[stop.status]} dot>{t(`status_${stop.status === 'unassigned' ? 'assigned' : stop.status}`)}</Badge>
            {stop.carried && <Badge size="sm" tone="warning">{t('earlier')}</Badge>}
          </div>
          <p className="tabular text-xs text-muted" dir="ltr">{t('order', { ref: stop.order_ref || '' })}</p>
          <p className="mt-1 flex items-start gap-1.5 text-sm text-body"><MapPinIcon className="mt-0.5 h-4 w-4 shrink-0 text-muted" aria-hidden="true" /><span dir="auto">{[stop.address_text, stop.city].filter(Boolean).join(', ') || '—'}</span></p>
          {stop.notes && <p className="mt-1 rounded-lg bg-surface-2 px-2.5 py-1.5 text-sm text-body" dir="auto">{stop.notes}</p>}
          <p className="mt-2">{stop.cod_amount > 0 ? <Badge tone="warning" icon={BanknotesIcon}>{t('collect', { amount: f.money(stop.cod_amount, stop.currency) })}</Badge> : <Badge tone="success">{t('prepaid')}</Badge>}</p>
        </div>
      </div>
      {open && (
        <>
          <div className="grid grid-cols-3 border-t border-line-soft">
            {[{ href: stop.links.navigate, icon: MapPinIcon, label: t('navigate'), ext: true }, { href: stop.links.call, icon: PhoneIcon, label: t('call') }, { href: stop.links.whatsapp, icon: ChatBubbleOvalLeftEllipsisIcon, label: t('whatsapp'), ext: true }].map(l => (
              <a key={l.label} href={l.href || undefined} aria-disabled={!l.href} target={l.ext ? '_blank' : undefined} rel="noopener noreferrer"
                className={cn('flex flex-col items-center gap-1 py-3 text-xs font-medium text-ink transition hover:bg-surface-2', !l.href && 'pointer-events-none opacity-40')}>
                <l.icon className="h-5 w-5 text-[var(--accent)]" aria-hidden="true" />{l.label}
              </a>
            ))}
          </div>
          {mode === 'none' && (
            <div className="flex flex-col gap-2 border-t border-line-soft p-4">
              {stop.status === 'assigned' && <AccentButton loading={busy === 'picked_up'} onClick={() => status('picked_up')}>{t('picked_up')}</AccentButton>}
              {stop.status === 'picked_up' && <AccentButton loading={busy === 'on_the_way'} onClick={() => status('on_the_way')}>{t('on_the_way')}</AccentButton>}
              {stop.status !== 'assigned' && <AccentButton onClick={() => setMode('deliver')}>{t('deliver')}</AccentButton>}
              <Button variant="danger-soft" onClick={() => setMode('fail')}>{t('fail')}</Button>
            </div>
          )}
          {mode === 'deliver' && (
            <div className="flex flex-col gap-4 border-t border-line-soft p-4">
              <p className="font-semibold text-ink">{t('deliver_title')}</p>
              {stop.cod_amount > 0 && (
                <label className="flex flex-col gap-1.5 text-sm font-medium text-ink">{t('cash_received')}
                  <Input type="number" inputMode="decimal" dir="ltr" min={0} step="0.01" value={cash} onChange={e => setCash(e.target.value)} />
                </label>
              )}
              {(proof.require_photo || stop.has_photo) && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="flex items-center gap-2 text-sm font-medium text-ink"><CameraIcon className="h-4 w-4" aria-hidden="true" />{t('photo')}{proof.require_photo && !stop.has_photo && <Badge size="sm" tone="info">{t('required')}</Badge>}{stop.has_photo && <Badge size="sm" tone="success">{t('photo_saved')}</Badge>}</span>
                  <input ref={fileRef} type="file" accept="image/*" capture="environment" className="sr-only" aria-label={t('photo_take')}
                    onChange={async e => { const file = e.target.files?.[0]; e.target.value = ''; if (!file) return; try { await act('photo', { action: 'photo', photo: await fileToDataUrl(file) }) } catch (err) { onError(err) } }} />
                  <Button size="sm" variant="secondary" icon={CameraIcon} loading={busy === 'photo'} onClick={() => fileRef.current?.click()}>{stop.has_photo ? t('photo_retake') : t('photo_take')}</Button>
                </div>
              )}
              {proof.require_signature && (
                <div className="flex flex-col gap-2">
                  <span className="flex items-center gap-2 text-sm font-medium text-ink"><PencilIcon className="h-4 w-4" aria-hidden="true" />{t('signature')}{stop.has_signature ? <Badge size="sm" tone="success">{t('signature_saved')}</Badge> : <Badge size="sm" tone="info">{t('required')}</Badge>}</span>
                  {!stop.has_signature && (
                    <>
                      <p className="text-xs text-muted">{t('sign_here')}</p>
                      <SignaturePad value={sig} onChange={setSig} label={t('signature')} />
                      <div className="flex justify-end gap-2">
                        <Button size="sm" variant="ghost" onClick={() => setSig([])}>{t('clear')}</Button>
                        <Button size="sm" variant="secondary" disabled={!sig.length} loading={busy === 'signature'} onClick={() => act('signature', { action: 'signature', strokes: sig })}>{t('save_signature')}</Button>
                      </div>
                    </>
                  )}
                </div>
              )}
              {proof.require_otp && (
                <div className="flex flex-col gap-2">
                  <span className="flex items-center gap-2 text-sm font-medium text-ink"><KeyIcon className="h-4 w-4" aria-hidden="true" />{t('code')}{stop.otp_verified_at ? <Badge size="sm" tone="success">{t('code_ok')}</Badge> : <Badge size="sm" tone="info">{t('required')}</Badge>}</span>
                  {!stop.otp_verified_at && (
                    <>
                      {stop.otp_sent_at && !stop.otp_locked && (
                        <div className="flex gap-2">
                          <Input dir="ltr" inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder={t('code_enter')} value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ''))} className="tabular text-center text-lg tracking-[0.4em]" />
                          <Button disabled={code.length < 4} loading={busy === 'otp_verify'} onClick={() => act('otp_verify', { action: 'otp_verify', code }, () => setCode(''))}>{t('confirm')}</Button>
                        </div>
                      )}
                      <Button size="sm" variant="secondary" loading={busy === 'otp_send'} disabled={!stop.customer_phone} onClick={() => act('otp_send', { action: 'otp_send' }, () => setInfo(t('code_sent')))}>{stop.otp_sent_at ? t('code_resend') : t('code_send')}</Button>
                    </>
                  )}
                </div>
              )}
              {info && <p className="text-sm text-success" role="status">{info}</p>}
              <div className="grid grid-cols-2 gap-2">
                <Button variant="ghost" onClick={() => setMode('none')}>{t('cancel')}</Button>
                <AccentButton loading={busy === 'delivered'} onClick={() => status('delivered', stop.cod_amount > 0 ? { cash_collected: cash === '' ? null : Number(cash) } : {})}>{t('deliver')}</AccentButton>
              </div>
            </div>
          )}
          {mode === 'fail' && (
            <div className="flex flex-col gap-3 border-t border-line-soft p-4">
              <p className="font-semibold text-ink">{t('fail_title')}</p>
              <Select aria-label={t('fail_title')} value={reason} onChange={e => setReason(e.target.value)} options={REASONS.map(r => ({ value: r, label: t(`r_${r}`) }))} />
              <Textarea rows={2} maxLength={500} placeholder={t('note')} aria-label={t('note')} value={note} onChange={e => setNote(e.target.value)} />
              <div className="grid grid-cols-2 gap-2">
                <Button variant="ghost" onClick={() => setMode('none')}>{t('cancel')}</Button>
                <Button variant="danger" loading={busy === 'failed'} onClick={() => status('failed', { reason, note })}>{t('submit_fail')}</Button>
              </div>
            </div>
          )}
        </>
      )}
    </Card>
  )
}

export default function CourierRoutePage() {
  const router = useRouter()
  const token = typeof router.query.token === 'string' ? router.query.token : ''
  const { t } = useT(messages)
  const f = usePublicFormat()
  const base = `/api/delivery/courier/${encodeURIComponent(token)}`
  const call = useApi(base)
  const [data, setData] = useState<Route | null>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'not_found' | 'error'>('loading')
  useRecordLang(data?.courier.language)
  const [toast, setToast] = useState<string | null>(null)
  const [sharing, setSharing] = useState<'off' | 'on' | 'denied'>('off')
  const watchRef = useRef<number | null>(null)
  const lastSent = useRef(0)

  const load = useCallback((quiet = false) => {
    if (!token) return
    if (!quiet) setState('loading')
    call('').then((r: Route) => { setData(r); setState('ready') })
      .catch(e => { if (!quiet) setState(e?.response?.status === 404 || e?.response?.status === 403 ? 'not_found' : 'error') })
  }, [token, call])
  useEffect(() => { load() }, [load])
  useEffect(() => {
    const id = setInterval(() => { if (document.visibilityState === 'visible') load(true) }, 60_000)
    return () => clearInterval(id)
  }, [load])
  useEffect(() => () => { if (watchRef.current !== null) navigator.geolocation?.clearWatch(watchRef.current) }, [])
  useEffect(() => { if (!toast) return; const id = setTimeout(() => setToast(null), 4000); return () => clearTimeout(id) }, [toast])

  const share = () => {
    if (!navigator.geolocation) { setSharing('denied'); return }
    watchRef.current = navigator.geolocation.watchPosition(p => {
      setSharing('on')
      if (Date.now() - lastSent.current < 45_000) return
      lastSent.current = Date.now()
      call('', { lat: p.coords.latitude, lng: p.coords.longitude }).catch(() => undefined)
    }, () => setSharing('denied'), { enableHighAccuracy: true, maximumAge: 30_000 })
  }
  const onError = (e: unknown) => {
    const { code, missing } = (e as { response?: { data?: { code?: string; missing?: string[] } } })?.response?.data || {}
    if (code === 'proof_missing' && missing?.length) {
      const names: Record<string, string> = { photo: t('photo'), signature: t('signature'), otp: t('code'), cash: t('cash_received') }
      setToast(t('err_proof_needs', { list: missing.map(m => names[m] || m).join(t('list_sep')) }))
      return
    }
    const key = code ? `err_${code}` : 'err_generic'
    setToast(key in messages.en ? t(key as 'err_generic') : t('err_generic'))
    if (code === 'conflict') load(true)
  }
  const onChanged = (s: Stop) => setData(d => (d ? { ...d, jobs: d.jobs.map(j => (j.id === s.id ? { ...j, ...s, carried: j.carried } : j)) } : d))

  if (state === 'loading' || !router.isReady) return <PublicShell title={t('route_title')}><PublicLoading /></PublicShell>
  if (state === 'not_found') return <PublicShell title={t('link_invalid')}><PublicNotice kind="not_found" title={t('link_invalid')} desc={t('link_invalid_desc')} /></PublicShell>
  if (state === 'error' || !data) return <PublicShell title={t('route_title')}><PublicNotice kind="error" action={<Button icon={ArrowPathIcon} onClick={() => load()}>{t('refresh')}</Button>} /></PublicShell>

  const jobs = data.jobs
  const total = jobs.filter(j => j.status !== 'cancelled').length
  const done = jobs.filter(j => j.status === 'delivered' || j.status === 'failed').length
  const order = [...jobs].sort((a, b) => Number(['delivered', 'failed', 'cancelled'].includes(a.status)) - Number(['delivered', 'failed', 'cancelled'].includes(b.status)))

  return (
    <PublicShell business={{ name: data.store }} title={t('route_title')}>
      <div className="mx-auto flex max-w-xl flex-col gap-4">
        <div className="flex items-end justify-between gap-3">
          <div>
            <p className="text-sm text-muted">{t('hello', { name: data.courier.name.split(' ')[0] })}</p>
            <h1 className="text-2xl font-bold text-ink">{t('route_title')}</h1>
            <p className="text-sm text-muted">{f.keyLong(data.date)}</p>
          </div>
          <Button size="sm" variant="secondary" icon={ArrowPathIcon} onClick={() => load(true)}>{t('refresh')}</Button>
        </div>
        {total > 0 && (
          <Card padding="sm" className="flex flex-col gap-2">
            <p className="text-sm font-medium text-ink">{t('progress', { done: f.number(done), total: f.number(total) })}</p>
            <ProgressBar value={total ? (done / total) * 100 : 0} size="sm" />
            {data.cash.currencies.map(c => <p key={c.currency} className="flex items-center gap-2 pt-1 text-sm text-muted"><BanknotesIcon className="h-4 w-4" aria-hidden="true" />{t('cash_line', { collected: f.money(c.collected, c.currency), due: f.money(c.due, c.currency) })}</p>)}
          </Card>
        )}
        <button type="button" onClick={share} disabled={sharing === 'on'}
          className={cn('flex items-center gap-3 rounded-card border px-4 py-3 text-start text-sm transition', sharing === 'on' ? 'border-success/30 bg-success-bg text-success' : 'border-line-soft bg-surface text-ink hover:bg-surface-2')}>
          <SignalIcon className={cn('h-5 w-5 shrink-0', sharing === 'on' && 'animate-pulse')} aria-hidden="true" />
          <span><span className="block font-medium">{sharing === 'on' ? t('sharing') : t('share_location')}</span><span className="block text-xs opacity-80">{sharing === 'denied' ? t('location_denied') : t('share_hint')}</span></span>
        </button>
        {total === 0 ? <PublicNotice kind="info" title={t('empty')} desc={t('empty_desc')} />
          : done === total ? <PublicNotice kind="info" title={t('done_title')} desc={t('done_desc')} /> : null}
        {order.filter(j => j.status !== 'cancelled').map(j => (
          <StopCard key={j.id} stop={j} n={jobs.indexOf(j) + 1} proof={data.proof} call={call as never} onChanged={onChanged} onError={onError} />
        ))}
      </div>
      {toast && <div role="alert" className="fixed inset-x-4 bottom-6 z-50 mx-auto max-w-md rounded-card bg-[#04282C] px-4 py-3 text-center text-sm font-medium text-white shadow-hero">{toast}</div>}
    </PublicShell>
  )
}
