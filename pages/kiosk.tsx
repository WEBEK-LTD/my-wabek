// Shop tablet / kiosk mode (field-team #117): /kiosk, full screen, paired
// with a code from the dashboard. Works offline: the page is cached by
// /kiosk-sw.js and customer submissions wait in a local queue.
import { symbolOrder } from '@/lib/symbol-order'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Head from 'next/head'
import {
  ArrowLeftIcon, ArrowRightIcon, BackspaceIcon, CheckCircleIcon, ExclamationTriangleIcon, FaceSmileIcon, GiftIcon, LanguageIcon, QueueListIcon,
  ShoppingBagIcon, SignalSlashIcon, CloudArrowUpIcon, PhotoIcon, LockClosedIcon,
} from '@heroicons/react/24/outline'
import { cn } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import { LANGUAGES, setStoredLang, whenLangLoaded } from '@/lib/i18n'
import messages from '@/locales/public/kiosk'
import { QrCode } from '@/components/appointments/QrCode'
import type { KioskConfig, KioskProduct } from '@/lib/field-team/kiosk'
import type { KioskMode } from '@/lib/field-team/core/kiosk'
import { kioskPhone } from '@/lib/field-team/core/kiosk'
import {
  KioskHttpError, flushQueue, getCachedConfig, getToken, loadProducts, pair, pinMatches, queueSize, refreshConfig, retryNow, setCachedConfig, setToken, submit, type SubmitOutcome,
} from '@/lib/field-team/kiosk-client'

type Screen = { k: 'home' } | { k: 'checkin' } | { k: 'loyalty' } | { k: 'feedback' } | { k: 'catalog' } | { k: 'product'; product: KioskProduct }
  | { k: 'result'; mode: KioskMode; outcome: SubmitOutcome; product?: string }
const MODE_ICON: Record<KioskMode, React.ElementType> = { checkin: QueueListIcon, loyalty: GiftIcon, feedback: FaceSmileIcon, catalog: ShoppingBagIcon }
const FACES = ['😞', '🙁', '😐', '🙂', '😍']

/** The tablet's language; the one a customer picks is for that customer only. */
function useLang(cfg: KioskConfig | null, chosen: string | null) {
  const own = cfg?.settings.language && cfg.settings.language !== 'auto' ? cfg.settings.language : cfg?.business.language
  const want = chosen || own
  useEffect(() => {
    if (!want) return
    let stop = false
    whenLangLoaded(want, () => { if (!stop) { setStoredLang(want); window.dispatchEvent(new CustomEvent('langchange', { detail: want })) } })
    return () => { stop = true }
  }, [want])
}

function Keypad({ value, onChange, label, onOk }: { value: string; onChange: (v: string) => void; label: string; /** An OK key instead of "+". */ onOk?: () => void }) {
  const { t } = useT(messages)
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', onOk ? 'OK' : '+', '0', '⌫']
  return (
    <div className="grid grid-cols-3 gap-2" role="group" aria-label={label} dir="ltr">
      {keys.map(k => (
        <button key={k} type="button" aria-label={k === '⌫' ? t('delete_digit') : k}
          onClick={() => k === 'OK' ? onOk?.() : onChange(k === '⌫' ? value.slice(0, -1) : k === '+' ? (value.startsWith('+') ? value : `+${value}`) : `${value}${k}`.slice(0, 18))}
          className="flex h-16 items-center justify-center rounded-2xl border border-line bg-surface text-2xl font-semibold text-ink shadow-sm active:scale-[0.97] active:bg-surface-3">
          {k === '⌫' ? <BackspaceIcon className="h-7 w-7" aria-hidden="true" /> : k}
        </button>
      ))}
    </div>
  )
}

function BigInput(props: React.InputHTMLAttributes<HTMLInputElement> & { label: string; error?: string | null }) {
  const { label, error, className, ...rest } = props
  return (
    <label className="flex flex-col gap-2">
      <span className="text-lg font-medium text-ink">{label}</span>
      <input {...rest} className={cn('h-16 rounded-2xl border bg-surface px-5 text-2xl text-ink outline-none focus:border-brand focus:ring-4 focus:ring-brand/20', error ? 'border-danger' : 'border-line', className)} />
      {error && <span role="alert" className="text-base text-danger">{error}</span>}
    </label>
  )
}

function Consent({ text, checked, onChange, error }: { text: string; checked: boolean; onChange: (v: boolean) => void; error?: string | null }) {
  return (
    <label className={cn('flex cursor-pointer items-start gap-4 rounded-2xl border p-4', error ? 'border-danger' : 'border-line', checked && 'bg-chip/40')}>
      <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} className="mt-1 h-7 w-7 shrink-0 accent-[var(--kiosk-accent)]" />
      <span className="text-base leading-relaxed text-body" dir="auto">{text}</span>
    </label>
  )
}

function PrimaryButton({ children, onClick, disabled, busy, type = 'button' }: { children: React.ReactNode; onClick?: () => void; disabled?: boolean; busy?: boolean; type?: 'button' | 'submit' }) {
  return (
    <button type={type} onClick={onClick} disabled={disabled || busy}
      className="flex h-16 w-full items-center justify-center gap-2 rounded-2xl px-6 text-xl font-bold text-white shadow-card transition active:scale-[0.99] disabled:opacity-50"
      style={{ background: 'var(--kiosk-accent)' }}>
      {busy ? <span className="h-6 w-6 animate-spin rounded-full border-2 border-white/40 border-t-white" aria-hidden="true" /> : null}{children}
    </button>
  )
}

export default function KioskPage() {
  const { t, dir, lang, fmtNumber, fmtTime } = useT(messages)
  const [cfg, setCfg] = useState<KioskConfig | null>(null)
  const [ready, setReady] = useState(false)
  const [screen, setScreen] = useState<Screen>({ k: 'home' })
  const [online, setOnline] = useState(true)
  const [pending, setPending] = useState(0)
  const [staff, setStaff] = useState<'pin' | 'menu' | null>(null)
  const [chosenLang, setChosenLang] = useState<string | null>(null)
  const [browse, setBrowse] = useState<Browse>(NO_BROWSE)
  const idle = useRef<ReturnType<typeof setTimeout> | null>(null)
  useLang(cfg, chosenLang)
  const home = useCallback(() => { setScreen({ k: 'home' }); setBrowse(NO_BROWSE) }, [])
  /** Ready for the next customer. */
  const startOver = useCallback(() => { home(); setChosenLang(null) }, [home])

  // Boot: cached config first (offline), then the server.
  useEffect(() => {
    try { localStorage.removeItem('wabek_kiosk_lang_chosen') } catch { /* no storage */ }
    setCfg(getCachedConfig())
    setOnline(navigator.onLine)
    setPending(queueSize())
    setReady(true)
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('/kiosk-sw.js', { scope: '/kiosk' }).catch(() => {})
    const on = () => { setOnline(true); flushQueue(true).then(setPending) }
    const off = () => setOnline(false)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off) }
  }, [])

  const reload = useCallback(async () => {
    if (!getToken()) return
    try { setCfg(await refreshConfig()) } catch (e) {
      if (e instanceof KioskHttpError && e.status === 401) { setToken(null); setCachedConfig(null); setCfg(null) }
    }
  }, [])
  useEffect(() => {
    reload()
    const i = setInterval(() => { reload(); flushQueue().then(setPending) }, 60_000)
    const j = setInterval(() => flushQueue().then(setPending), 15_000)
    return () => { clearInterval(i); clearInterval(j) }
  }, [reload])

  // Keep the screen awake while the kiosk is shown.
  useEffect(() => {
    let lock: { release: () => Promise<void> } | null = null
    const nav = navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } }
    const req = () => nav.wakeLock?.request('screen').then(l => { lock = l }).catch(() => {})
    req()
    const vis = () => { if (document.visibilityState === 'visible') req() }
    document.addEventListener('visibilitychange', vis)
    return () => { document.removeEventListener('visibilitychange', vis); lock?.release().catch(() => {}) }
  }, [])

  // Idle reset.
  const idleMs = (cfg?.settings.idle_seconds || 60) * 1000
  const bump = useCallback(() => {
    if (idle.current) clearTimeout(idle.current)
    idle.current = setTimeout(() => { startOver(); setStaff(null) }, idleMs)
  }, [idleMs, startOver])
  useEffect(() => {
    const evs = ['pointerdown', 'keydown', 'touchstart']
    evs.forEach(e => window.addEventListener(e, bump, { passive: true }))
    bump()
    return () => { evs.forEach(e => window.removeEventListener(e, bump)); if (idle.current) clearTimeout(idle.current) }
  }, [bump])

  const accent = cfg?.settings.brand_color || '#12B5BE'
  const style = { ['--kiosk-accent' as string]: accent } as React.CSSProperties
  const after = (o: SubmitOutcome) => { setPending(queueSize()); return o }

  return (
    <div dir={dir} lang={lang} style={style} className="flex min-h-[100dvh] select-none flex-col bg-surface-2 text-ink">
      <Head>
        <title>{cfg?.business.name ? `${cfg.business.name} · ${t('title')}` : t('title')}</title>
        <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover" />
        <meta name="robots" content="noindex" />
        <meta name="theme-color" content={accent} />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <link rel="manifest" href="/kiosk.webmanifest" />
      </Head>
      {!ready ? null : !cfg ? <PairScreen onPaired={c => { setCfg(c); setScreen({ k: 'home' }) }} /> : (
        <>
          <TopBar cfg={cfg} online={online} pending={pending} onLang={setChosenLang} onHome={home} onStaff={() => setStaff(cfg.device.exit_pin_digest ? 'pin' : 'menu')} showHome={screen.k !== 'home'} />
          <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col px-5 pb-8 pt-4 sm:px-8">
            {screen.k === 'home' && <Home cfg={cfg} go={m => setScreen({ k: m })} />}
            {screen.k === 'checkin' && <CheckinFlow cfg={cfg} onDone={o => setScreen({ k: 'result', mode: 'checkin', outcome: after(o) })} onRefused={reload} onBack={home} />}
            {screen.k === 'loyalty' && <LoyaltyFlow cfg={cfg} onDone={o => setScreen({ k: 'result', mode: 'loyalty', outcome: after(o) })} onRefused={reload} onBack={home} />}
            {screen.k === 'feedback' && <FeedbackFlow onDone={o => setScreen({ k: 'result', mode: 'feedback', outcome: after(o) })} onRefused={reload} onBack={home} />}
            {screen.k === 'catalog' && <Catalog cfg={cfg} browse={browse} setBrowse={setBrowse} open={product => setScreen({ k: 'product', product })} onBack={home} />}
            {screen.k === 'product' && <ProductFlow cfg={cfg} product={screen.product} onRefused={reload} onDone={(o, name) => setScreen({ k: 'result', mode: 'catalog', outcome: after(o), product: name })} onBack={() => setScreen({ k: 'catalog' })} />}
            {screen.k === 'result' && <Result screen={screen} online={online} onOutcome={o => { setPending(queueSize()); setScreen({ ...screen, outcome: o }) }} onHome={startOver} fmtNumber={fmtNumber} fmtTime={fmtTime} />}
          </main>
          {staff && <StaffPanel cfg={cfg} stage={staff} setStage={setStaff} pending={pending}
            onSync={() => flushQueue(true).then(setPending)} onReload={reload}
            onUnpair={() => { setToken(null); setCachedConfig(null); setCfg(null); setStaff(null) }} />}
        </>
      )}
    </div>
  )
}

function TopBar({ cfg, online, pending, onLang, onHome, onStaff, showHome }: { cfg: KioskConfig; online: boolean; pending: number; onLang: (code: string) => void; onHome: () => void; onStaff: () => void; showHome: boolean }) {
  const { t, fmtNumber, lang } = useT(messages)
  const press = useRef<ReturnType<typeof setTimeout> | null>(null)
  const start = () => { press.current = setTimeout(onStaff, 2500) }
  const stop = () => { if (press.current) clearTimeout(press.current) }
  return (
    <header className="flex items-center gap-3 border-b border-line-soft bg-surface px-5 py-3 sm:px-8">
      <button type="button" onPointerDown={start} onPointerUp={stop} onPointerLeave={stop} onContextMenu={e => e.preventDefault()} aria-label={t('staff')}
        className="flex min-w-0 items-center gap-3 text-start">
        {cfg.business.logo_url
          // eslint-disable-next-line @next/next/no-img-element
          ? <img src={cfg.business.logo_url} alt="" className="h-11 w-11 shrink-0 rounded-xl object-contain" />
          : <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-lg font-bold text-white" style={{ background: 'var(--kiosk-accent)' }}>{(cfg.business.name || 'W').trim().charAt(0).toUpperCase()}</span>}
        <span className="min-w-0"><span className="block truncate text-lg font-bold" dir="auto">{cfg.business.name}</span>{cfg.device.branch && <span className="block truncate text-sm text-muted" dir="auto">{cfg.device.branch}</span>}</span>
      </button>
      <div className="ms-auto flex items-center gap-2">
        {!online && <span className="flex items-center gap-1.5 rounded-full bg-warning-bg px-3 py-1.5 text-sm font-medium text-warning"><SignalSlashIcon className="h-4 w-4" aria-hidden="true" />{t('offline')}</span>}
        {pending > 0 && <span className="flex items-center gap-1.5 rounded-full bg-surface-3 px-3 py-1.5 text-sm text-muted"><CloudArrowUpIcon className="h-4 w-4" aria-hidden="true" /><span className="hidden sm:inline">{t('pending', { n: fmtNumber(pending) })}</span><span className="sm:hidden">{fmtNumber(pending)}</span></span>}
        <label className="relative flex items-center">
          <span className="sr-only">{t('language')}</span>
          <LanguageIcon className="pointer-events-none absolute start-3 h-5 w-5 text-muted" aria-hidden="true" />
          <select value={lang} onChange={e => onLang(e.target.value)} className="h-12 rounded-full border border-line bg-surface pe-4 ps-10 text-base">
            {LANGUAGES.map(l => <option key={l.code} value={l.code}>{l.name}</option>)}
          </select>
        </label>
        {showHome && <button type="button" onClick={onHome} className="flex h-12 items-center gap-2 rounded-full border border-line bg-surface px-4 text-base font-medium"><ArrowLeftIcon className="h-5 w-5 rtl:rotate-180" aria-hidden="true" />{t('back')}</button>}
      </div>
    </header>
  )
}

function PairScreen({ onPaired }: { onPaired: (c: KioskConfig) => void }) {
  const { t } = useT(messages)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const go = async () => {
    setBusy(true); setErr(null)
    try { onPaired(await pair(code)) } catch (e) { setErr(e instanceof KioskHttpError && e.status === 429 ? t('pair_rate') : e instanceof KioskHttpError ? t('pair_bad') : t('error')) } finally { setBusy(false) }
  }
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-6 px-6 py-10">
      <span className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-brand-gradient text-[#04282C] shadow-glow"><LockClosedIcon className="h-8 w-8" aria-hidden="true" /></span>
      <div className="text-center"><h1 className="text-3xl font-bold">{t('pair_title')}</h1><p className="mt-2 text-base text-muted">{t('pair_desc')}</p></div>
      <p className="h-16 rounded-2xl border border-line bg-surface text-center font-mono text-4xl font-bold leading-[4rem] tracking-[0.4em]" dir="ltr" aria-live="polite">{code || '······'}</p>
      {err && <p role="alert" className="rounded-xl bg-danger-bg px-4 py-3 text-center text-base text-danger">{err}</p>}
      <div className="grid grid-cols-3 gap-2" dir="ltr">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '⌫'].map((k, i) => k === '' ? <span key="gap" /> : (
          <button key={k} type="button" aria-label={k === '⌫' ? t('delete_digit') : k} onClick={() => setCode(c => (k === '⌫' ? c.slice(0, -1) : (c + k).slice(0, 6)))}
            className="flex h-16 items-center justify-center rounded-2xl border border-line bg-surface text-2xl font-semibold active:bg-surface-3">
            {k === '⌫' ? <BackspaceIcon className="h-7 w-7" aria-hidden="true" /> : k}
          </button>
        ))}
      </div>
      <button type="button" onClick={go} disabled={code.length !== 6 || busy} className="h-16 rounded-2xl bg-brand-gradient text-xl font-bold text-[#04282C] disabled:opacity-50">{t('pair_go')}</button>
    </main>
  )
}

function Home({ cfg, go }: { cfg: KioskConfig; go: (m: KioskMode) => void }) {
  const { t } = useT(messages)
  const modes = cfg.device.modes
  return (
    <div className="flex flex-1 flex-col justify-center gap-8 py-6">
      <div className="text-center">
        <h1 className="text-4xl font-bold sm:text-5xl" dir="auto">{cfg.settings.welcome || t('welcome')}</h1>
        <p className="mt-3 text-xl text-muted">{t('choose')}</p>
      </div>
      {!modes.length ? <p className="text-center text-lg text-muted">{t('mode_off')}</p> : (
        <div className={cn('grid gap-4', modes.length > 1 && 'sm:grid-cols-2')}>
          {modes.map(m => {
            const Icon = MODE_ICON[m]
            return (
              <button key={m} type="button" onClick={() => go(m)}
                className="flex min-h-[150px] items-center gap-5 rounded-3xl border border-line bg-surface p-6 text-start shadow-card transition active:scale-[0.99]">
                <span className="flex h-20 w-20 shrink-0 items-center justify-center rounded-2xl text-white" style={{ background: 'var(--kiosk-accent)' }}><Icon className="h-10 w-10" aria-hidden="true" /></span>
                <span className="min-w-0"><span className="block text-2xl font-bold">{t(`mode_${m}`)}</span><span className="mt-1 block text-lg text-muted">{t(`mode_${m}_sub`)}</span></span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

function useForm(cfg: KioskConfig, needPhone: boolean, needConsent: boolean) {
  const { t } = useT(messages)
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [consent, setConsent] = useState(false)
  const [errors, setErrors] = useState<{ phone?: string; consent?: string }>({})
  const validate = () => {
    const e: typeof errors = {}
    const p = phone.trim() ? kioskPhone(phone, cfg.settings.country_code) : null
    if ((needPhone || phone.trim()) && !p) e.phone = t('phone_bad')
    if (needConsent && !consent) e.consent = t('consent_required')
    setErrors(e)
    return Object.keys(e).length ? null : { name: name.trim() || null, phone: p ? `+${p}` : null, consent }
  }
  // A number typed without its country code: show the full one that will be used.
  const full = /^\+|^00/.test(phone) ? null : kioskPhone(phone, cfg.settings.country_code)
  const hint = full && full !== phone ? t('phone_full', { n: `\u2066+${full}\u2069` }) : cfg.settings.country_code ? t('phone_hint_cc', { cc: `\u2066+${cfg.settings.country_code}\u2069` }) : t('phone_hint')
  return { name, setName, phone, setPhone, consent, setConsent, errors, setErrors, validate, hint }
}

function FlowCard({ title, desc, children, onBack }: { title: string; desc?: string; children: React.ReactNode; onBack: () => void }) {
  const { t } = useT(messages)
  return (
    <div className="flex flex-col gap-6 py-4">
      <div><h1 className="text-3xl font-bold">{title}</h1>{desc && <p className="mt-2 text-lg text-muted">{desc}</p>}</div>
      {children}
      <button type="button" onClick={onBack} className="self-center text-lg font-medium text-muted underline-offset-4 hover:underline">{t('back')}</button>
    </div>
  )
}

function invalidMessage(t: (k: 'phone_bad' | 'consent_required' | 'mode_off' | 'error') => string, o: SubmitOutcome) {
  if (o.kind !== 'invalid') return null
  if (o.code === 'invalid_phone') return t('phone_bad')
  if (o.code === 'consent_required') return t('consent_required')
  if (o.code === 'mode_disabled') return t('mode_off')
  return t('error')
}

function CheckinFlow({ cfg, onDone, onRefused, onBack }: { cfg: KioskConfig; onDone: (o: SubmitOutcome) => void; onRefused: () => void; onBack: () => void }) {
  const { t } = useT(messages)
  const f = useForm(cfg, false, false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const go = async () => {
    const v = f.validate(); if (!v) return
    setBusy(true); setErr(null)
    const o = await submit('checkin', { name: v.name, phone: v.phone, consent: !!v.phone && f.consent })
    setBusy(false)
    if (o.kind === 'invalid') { setErr(invalidMessage(t, o)); onRefused() } else onDone(o)
  }
  return (
    <FlowCard title={t('checkin_title')} desc={cfg.queue && !cfg.queue.is_open ? t('queue_closed') : t('checkin_desc')} onBack={onBack}>
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="flex flex-col gap-5">
          <BigInput label={t('name_optional')} value={f.name} maxLength={120} onChange={e => f.setName(e.target.value)} dir="auto" autoComplete="off" />
          <BigInput label={t('phone_optional')} value={f.phone} inputMode="none" readOnly dir="ltr" placeholder="+" error={f.errors.phone} aria-describedby="k-phone-hint" />
          <p id="k-phone-hint" className="-mt-3 text-base text-muted" aria-live="polite">{f.hint}</p>
          {f.phone.trim() && <Consent text={cfg.consent_text} checked={f.consent} onChange={f.setConsent} />}
        </div>
        <div className="flex flex-col gap-4">
          <Keypad value={f.phone} onChange={f.setPhone} label={t('phone')} />
          {err && <p role="alert" className="rounded-xl bg-danger-bg px-4 py-3 text-base text-danger">{err}</p>}
          <PrimaryButton onClick={go} busy={busy}>{t('submit')}<ArrowRightIcon className="h-6 w-6 rtl:rotate-180" aria-hidden="true" /></PrimaryButton>
        </div>
      </div>
    </FlowCard>
  )
}

function LoyaltyFlow({ cfg, onDone, onRefused, onBack }: { cfg: KioskConfig; onDone: (o: SubmitOutcome) => void; onRefused: () => void; onBack: () => void }) {
  const { t } = useT(messages)
  const f = useForm(cfg, true, true)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const go = async () => {
    const v = f.validate(); if (!v) return
    setBusy(true); setErr(null)
    const o = await submit('loyalty', { name: v.name, phone: v.phone, consent: true })
    setBusy(false)
    if (o.kind === 'invalid') { setErr(invalidMessage(t, o)); onRefused() } else onDone(o)
  }
  return (
    <FlowCard title={t('loyalty_title')} desc={t('loyalty_desc')} onBack={onBack}>
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="flex flex-col gap-5">
          <BigInput label={t('name')} value={f.name} maxLength={120} onChange={e => f.setName(e.target.value)} dir="auto" autoComplete="off" />
          <BigInput label={t('phone')} value={f.phone} inputMode="none" readOnly dir="ltr" placeholder="+" error={f.errors.phone} />
          <p className="-mt-3 text-base text-muted" aria-live="polite">{f.hint}</p>
          <Consent text={cfg.consent_text} checked={f.consent} onChange={f.setConsent} error={f.errors.consent} />
          {f.errors.consent && <p role="alert" className="-mt-3 text-base text-danger">{f.errors.consent}</p>}
        </div>
        <div className="flex flex-col gap-4">
          <Keypad value={f.phone} onChange={f.setPhone} label={t('phone')} />
          {err && <p role="alert" className="rounded-xl bg-danger-bg px-4 py-3 text-base text-danger">{err}</p>}
          <PrimaryButton onClick={go} busy={busy}>{t('submit')}<ArrowRightIcon className="h-6 w-6 rtl:rotate-180" aria-hidden="true" /></PrimaryButton>
        </div>
      </div>
    </FlowCard>
  )
}

function FeedbackFlow({ onDone, onRefused, onBack }: { onDone: (o: SubmitOutcome) => void; onRefused: () => void; onBack: () => void }) {
  const { t } = useT(messages)
  const [score, setScore] = useState<number | null>(null)
  const [comment, setComment] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const go = async () => {
    if (!score) return
    setBusy(true); setErr(null)
    const o = await submit('feedback', { score, comment: comment.trim() || null })
    setBusy(false)
    if (o.kind === 'invalid') { setErr(invalidMessage(t, o)); onRefused() } else onDone(o)
  }
  return (
    <FlowCard title={t('feedback_title')} onBack={onBack}>
      <div className="grid grid-cols-5 gap-3" role="radiogroup" aria-label={t('feedback_title')} dir="ltr">
        {FACES.map((f, i) => (
          <button key={i} type="button" role="radio" aria-checked={score === i + 1} aria-label={t(`face_${i + 1}` as 'face_1')} onClick={() => setScore(i + 1)}
            className={cn('flex flex-col items-center gap-2 rounded-3xl border-2 bg-surface py-5 transition active:scale-[0.97]', score === i + 1 ? 'border-[var(--kiosk-accent)] shadow-card' : 'border-line')}>
            <span className="text-5xl sm:text-6xl" aria-hidden="true">{f}</span>
            <span className="text-sm font-medium text-muted sm:text-base">{t(`face_${i + 1}` as 'face_1')}</span>
          </button>
        ))}
      </div>
      {score && (
        <>
          <label className="flex flex-col gap-2">
            <span className="text-lg font-medium">{t('feedback_comment')}</span>
            <textarea rows={3} maxLength={1000} value={comment} onChange={e => setComment(e.target.value)} dir="auto"
              className="rounded-2xl border border-line bg-surface px-5 py-4 text-xl outline-none focus:border-brand focus:ring-4 focus:ring-brand/20" />
          </label>
          {err && <p role="alert" className="rounded-xl bg-danger-bg px-4 py-3 text-base text-danger">{err}</p>}
          <PrimaryButton onClick={go} busy={busy}>{t('submit')}</PrimaryButton>
        </>
      )}
    </FlowCard>
  )
}

function money(v: number, currency: string, locale: string) {
  try { return symbolOrder(new Intl.NumberFormat(locale, { style: 'currency', currency }).format(v)) } catch { return `${v} ${currency}` }
}

/** Chosen category and the products loaded on top of the tablet's own list; kept while a product is open. */
interface Browse { cat: string | null; extra: Record<string, KioskProduct[]>; totals: Record<string, number> }
const NO_BROWSE: Browse = { cat: null, extra: {}, totals: {} }

function Catalog({ cfg, browse, setBrowse, open, onBack }: { cfg: KioskConfig; browse: Browse; setBrowse: React.Dispatch<React.SetStateAction<Browse>>; open: (p: KioskProduct) => void; onBack: () => void }) {
  const { t, locale } = useT(messages)
  const { cat, extra, totals } = browse
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const own = useCallback((c: string | null) => cfg.products.filter(p => !c || p.category === c), [cfg.products])
  const shown = useMemo(() => Array.from(new Map([...own(cat), ...(extra[cat || ''] || [])].map(p => [p.id, p])).values()), [own, extra, cat])
  // The tablet keeps the first 300 products; the rest of a bigger catalog comes from the server.
  const partial = (cfg.products_total ?? 0) > cfg.products.length
  const total = totals[cat || ''] ?? (cat ? undefined : cfg.products_total)
  const more = partial && (total === undefined || shown.length < total)
  const load = async (category: string | null, from: number) => {
    setBusy(true); setFailed(false)
    try {
      const r = await loadProducts(category, from)
      const k = category || ''
      setBrowse(b => ({ ...b, extra: { ...b.extra, [k]: [...(b.extra[k] || []), ...r.products] }, totals: { ...b.totals, [k]: r.total } }))
    } catch { setFailed(true) } finally { setBusy(false) }
  }
  const setCat = (c: string | null) => {
    setBrowse(b => ({ ...b, cat: c })); setFailed(false)
    if (c && partial && totals[c] === undefined) void load(c, own(c).length)
  }
  return (
    <FlowCard title={t('catalog_title')} onBack={onBack}>
      {cfg.categories.length > 1 && (
        <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
          {[null, ...cfg.categories].map(c => (
            <button key={c || 'all'} type="button" onClick={() => setCat(c)} aria-pressed={cat === c}
              className={cn('h-12 shrink-0 rounded-full border px-5 text-base font-medium', cat === c ? 'border-transparent text-white' : 'border-line bg-surface')}
              style={cat === c ? { background: 'var(--kiosk-accent)' } : undefined}>{c || t('all')}</button>
          ))}
        </div>
      )}
      {!shown.length ? !busy && !failed && <p className="py-10 text-center text-lg text-muted">{t('catalog_empty')}</p> : (
        <div className="grid grid-cols-2 gap-4 md:grid-cols-3">
          {shown.map(p => (
            <button key={p.id} type="button" onClick={() => open(p)} className="flex flex-col overflow-hidden rounded-3xl border border-line bg-surface text-start shadow-sm active:scale-[0.99]">
              <span className="flex aspect-square w-full items-center justify-center bg-surface-3">
                {p.image_url
                  // eslint-disable-next-line @next/next/no-img-element
                  ? <img src={p.image_url} alt="" className="h-full w-full object-cover" loading="lazy" />
                  : <PhotoIcon className="h-10 w-10 text-muted" aria-hidden="true" />}
              </span>
              <span className="flex flex-col gap-1 p-4">
                <span className="line-clamp-2 text-lg font-semibold" dir="auto">{p.name}</span>
                <span className="text-lg font-bold" style={{ color: 'var(--kiosk-accent)' }}>{money(p.price, p.currency, locale)}</span>
                {!p.in_stock && <span className="text-sm text-warning">{t('out_of_stock')}</span>}
              </span>
            </button>
          ))}
        </div>
      )}
      {failed && <p role="alert" className="rounded-xl bg-danger-bg px-4 py-3 text-center text-base text-danger">{t('catalog_failed')}</p>}
      {more && <PrimaryButton onClick={() => load(cat, shown.length)} busy={busy}>{t('show_more')}</PrimaryButton>}
    </FlowCard>
  )
}

function ProductFlow({ cfg, product: p, onDone, onRefused, onBack }: { cfg: KioskConfig; product: KioskProduct; onDone: (o: SubmitOutcome, name: string) => void; onRefused: () => void; onBack: () => void }) {
  const { t, locale } = useT(messages)
  const f = useForm(cfg, true, true)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const go = async () => {
    const v = f.validate(); if (!v) return
    setBusy(true); setErr(null)
    const o = await submit('catalog', { product_id: p.id, name: v.name, phone: v.phone, consent: true })
    setBusy(false)
    if (o.kind === 'invalid') { setErr(invalidMessage(t, o)); onRefused() } else onDone(o, p.name)
  }
  return (
    <FlowCard title={t('send_title', { name: p.name })} onBack={onBack}>
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="flex flex-col gap-4">
          <div className="flex gap-4 rounded-3xl border border-line bg-surface p-4">
            <span className="flex h-28 w-28 shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-surface-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {p.image_url ? <img src={p.image_url} alt="" className="h-full w-full object-cover" /> : <PhotoIcon className="h-10 w-10 text-muted" aria-hidden="true" />}
            </span>
            <span className="min-w-0">
              <span className="block text-xl font-bold" dir="auto">{p.name}</span>
              <span className="block text-xl font-bold" style={{ color: 'var(--kiosk-accent)' }}>{money(p.price, p.currency, locale)}</span>
              {p.description && <span className="mt-1 line-clamp-3 block text-base text-muted" dir="auto">{p.description}</span>}
            </span>
          </div>
          <BigInput label={t('phone')} value={f.phone} inputMode="none" readOnly dir="ltr" placeholder="+" error={f.errors.phone} />
          <Consent text={cfg.consent_text} checked={f.consent} onChange={f.setConsent} error={f.errors.consent} />
          {f.errors.consent && <p role="alert" className="-mt-2 text-base text-danger">{f.errors.consent}</p>}
        </div>
        <div className="flex flex-col gap-4">
          <Keypad value={f.phone} onChange={f.setPhone} label={t('phone')} />
          {err && <p role="alert" className="rounded-xl bg-danger-bg px-4 py-3 text-base text-danger">{err}</p>}
          <PrimaryButton onClick={go} busy={busy}>{t('send_me')}</PrimaryButton>
        </div>
      </div>
    </FlowCard>
  )
}

function Result({ screen, online, onOutcome, onHome, fmtNumber, fmtTime }: { screen: Extract<Screen, { k: 'result' }>; online: boolean; onOutcome: (o: SubmitOutcome) => void; onHome: () => void; fmtNumber: (n: number) => string; fmtTime: (v: string) => string }) {
  const { t } = useT(messages)
  const sending = screen.outcome.kind === 'queued' && online
  const [left, setLeft] = useState(12)
  const stay = sending || (screen.outcome.kind === 'done' && screen.outcome.result.chat_url) ? 45 : 12
  useEffect(() => { setLeft(stay) }, [stay, screen.outcome.kind])
  // The answer took too long: ask again while the customer is still here.
  const answered = useRef(onOutcome)
  answered.current = onOutcome
  useEffect(() => {
    const queued = screen.outcome
    if (!sending || queued.kind !== 'queued') return
    let stop = false
    let timer: ReturnType<typeof setTimeout>
    const again = () => { timer = setTimeout(async () => { const o = await retryNow(queued.item); if (stop) return; if (o) answered.current(o); else again() }, 4000) }
    again()
    return () => { stop = true; clearTimeout(timer) }
  }, [sending, screen.outcome])
  useEffect(() => { const i = setInterval(() => setLeft(n => { if (n <= 1) { clearInterval(i); onHome(); return 0 } return n - 1 }), 1000); return () => clearInterval(i) }, [onHome])
  const o = screen.outcome
  const r = o.kind === 'done' ? o.result : {}
  // The message could not be sent: the customer can write to the shop from the own phone.
  const chatUrl = screen.mode === 'catalog' && typeof r.chat_url === 'string' ? r.chat_url : null
  let title = ''
  const lines: string[] = []
  let big: string | null = null
  if (o.kind === 'queued') { title = screen.mode === 'feedback' ? t('feedback_thanks') : screen.mode === 'checkin' ? t('checked_in') : t('received'); lines.push(sending ? t('still_sending') : t('saved_offline')) }
  else if (o.kind === 'invalid') { title = t('not_done'); lines.push(invalidMessage(t, o)!) }
  else if (r.interrupted) { title = t('not_done'); lines.push(t('error')) }
  else if (screen.mode === 'checkin') {
    if (typeof r.ticket === 'string') {
      title = t('ticket_title'); big = r.ticket
      lines.push(Number(r.ahead) > 0 ? t('ticket_ahead', { n: fmtNumber(Number(r.ahead)) }) : t('ticket_none_ahead'))
      if (Number(r.wait_min) > 0) lines.push(t('ticket_wait', { min: fmtNumber(Number(r.wait_min)) }))
      if (r.message_sent) lines.push(t('ticket_whatsapp'))
    } else { title = t('checked_in'); lines.push(r.queue_closed ? t('queue_closed') : t('checked_in_desc')) }
    const a = r.appointment as { starts_at: string; service: string | null } | undefined
    if (a) lines.push(a.service ? t('appointment_service', { service: a.service, time: fmtTime(a.starts_at) }) : t('appointment', { time: fmtTime(a.starts_at) }))
  } else if (screen.mode === 'loyalty') {
    title = r.new_member ? t('loyalty_new') : t('loyalty_member')
    if (Number(r.points_added) > 0) lines.push(t('loyalty_points_added', { n: fmtNumber(Number(r.points_added)) }))
    lines.push(t('loyalty_balance', { n: fmtNumber(Number(r.points_balance) || 0) }))
    if (r.message_sent) lines.push(t('loyalty_whatsapp'))
  } else if (screen.mode === 'feedback') title = t('feedback_thanks')
  else if (screen.mode === 'catalog') { title = r.message_sent === false ? t('not_sent') : t('sent'); if (screen.product) lines.push(screen.product); if (chatUrl) lines.push(t('scan_to_chat')) }
  const warn = o.kind === 'invalid' || !!r.interrupted || (screen.mode === 'catalog' && o.kind === 'done' && r.message_sent === false)
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-6 py-10 text-center" aria-live="polite">
      <span className={cn('flex h-24 w-24 items-center justify-center rounded-full', warn ? 'bg-warning-bg text-warning' : 'text-white')} style={warn ? undefined : { background: 'var(--kiosk-accent)' }}>
        {warn ? <ExclamationTriangleIcon className="h-12 w-12" aria-hidden="true" /> : <CheckCircleIcon className="h-14 w-14" aria-hidden="true" />}
      </span>
      <h1 className="text-4xl font-bold" dir="auto">{title}</h1>
      {big && <p className="rounded-3xl border-4 px-10 py-4 font-mono text-7xl font-black tracking-wider" style={{ borderColor: 'var(--kiosk-accent)' }} dir="ltr">{big}</p>}
      {lines.map((l, i) => <p key={i} className="text-xl text-body" dir="auto">{l}</p>)}
      {chatUrl && <div className="rounded-3xl bg-white p-4"><QrCode value={chatUrl} size={220} label={t('scan_to_chat')} /></div>}
      <button type="button" onClick={onHome} className="mt-4 h-16 rounded-2xl border border-line bg-surface px-10 text-xl font-semibold">{t('done')}</button>
      <p className="text-sm text-muted">{t('reset_soon', { n: fmtNumber(left) })}</p>
    </div>
  )
}

function StaffPanel({ cfg, stage, setStage, pending, onSync, onReload, onUnpair }: {
  cfg: KioskConfig; stage: 'pin' | 'menu'; setStage: (s: 'pin' | 'menu' | null) => void; pending: number; onSync: () => void; onReload: () => void; onUnpair: () => void
}) {
  const { t, fmtNumber } = useT(messages)
  const [pin, setPin] = useState('')
  const [wrong, setWrong] = useState(false)
  const [confirmUnpair, setConfirmUnpair] = useState(false)
  useEffect(() => {
    if (stage !== 'pin' || pin.length < 4 || !cfg.device.exit_pin_digest) return
    pinMatches(cfg.device.id, pin, cfg.device.exit_pin_digest).then(ok => { if (ok) { setStage('menu'); setPin('') } else if (pin.length >= 8) { setWrong(true); setPin('') } })
  }, [pin, stage, cfg.device, setStage])
  const checkPin = async () => {
    if (cfg.device.exit_pin_digest && await pinMatches(cfg.device.id, pin, cfg.device.exit_pin_digest)) setStage('menu'); else setWrong(true)
    setPin('')
  }
  const item = 'flex h-14 w-full items-center justify-center rounded-2xl border border-line bg-surface px-5 text-lg font-semibold'
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6" role="dialog" aria-modal="true" aria-label={t('staff_menu')}>
      <div className="w-full max-w-sm rounded-3xl bg-surface p-6 shadow-dropdown">
        {stage === 'pin' ? (
          <div className="flex flex-col gap-4">
            <h2 className="text-center text-xl font-bold">{t('staff_pin')}</h2>
            <p className="h-14 rounded-2xl border border-line text-center font-mono text-3xl leading-[3.5rem] tracking-[0.5em]" dir="ltr">{'•'.repeat(pin.length)}</p>
            {wrong && <p role="alert" className="text-center text-danger">{t('staff_wrong')}</p>}
            <Keypad value={pin} onChange={v => { setWrong(false); setPin(v.replace(/\D/g, '').slice(0, 8)) }} label={t('staff_pin')} onOk={() => { if (pin) void checkPin() }} />
            <button type="button" className={item} onClick={() => setStage(null)}>{t('staff_close')}</button>
          </div>
        ) : confirmUnpair ? (
          <div className="flex flex-col gap-4 text-center">
            <p className="text-lg">{t('staff_unpair_confirm')}</p>
            <button type="button" className={cn(item, 'border-danger text-danger')} onClick={onUnpair}>{t('staff_unpair')}</button>
            <button type="button" className={item} onClick={() => setConfirmUnpair(false)}>{t('back')}</button>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <h2 className="text-center text-xl font-bold">{t('staff_menu')}</h2>
            <p className="text-center text-sm text-muted">{cfg.device.name}{pending ? ` · ${t('pending', { n: fmtNumber(pending) })}` : ` · ${t('synced')}`}</p>
            <button type="button" className={item} onClick={onSync}>{t('staff_sync')}</button>
            <button type="button" className={item} onClick={onReload}>{t('staff_refresh')}</button>
            <button type="button" className={item} onClick={() => document.documentElement.requestFullscreen?.().catch(() => {})}>{t('staff_fullscreen')}</button>
            <button type="button" className={cn(item, 'text-danger')} onClick={() => setConfirmUnpair(true)}>{t('staff_unpair')}</button>
            <button type="button" className={cn(item, 'border-transparent text-white')} style={{ background: 'var(--kiosk-accent)' }} onClick={() => setStage(null)}>{t('staff_close')}</button>
          </div>
        )}
      </div>
    </div>
  )
}
