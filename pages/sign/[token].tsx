// Public signing page: review → verify (one-time code on WhatsApp) → sign.
// Mobile-first; shown in the contract's language and direction.
import { useEffect, useRef, useState } from 'react'
import Head from 'next/head'
import { useRouter } from 'next/router'
import axios from 'axios'
import {
  CheckBadgeIcon, CheckCircleIcon, ClockIcon, DocumentTextIcon, ExclamationTriangleIcon, FingerPrintIcon, LinkSlashIcon,
  LockClosedIcon, PencilIcon, ShieldCheckIcon, XCircleIcon,
} from '@heroicons/react/24/outline'
import { Button, Checkbox, Input, Modal, Spinner, Textarea, cn } from '@/components/ui'
import { SignaturePad, type SignaturePadHandle } from '@/components/crm-support/contracts/SignaturePad'
import { localeFor, translate } from '@/lib/i18n-local'
import dict from '@/locales/dashboard/crm-support/sign'

interface PublicContract {
  title: string
  body: string
  language: 'en' | 'ar' | 'fr' | 'tr'
  status: 'sent' | 'viewed' | 'signed' | 'declined' | 'expired' | 'void'
  business: string
  signer_name: string | null
  phone_masked: string
  expires_at: string | null
  signed_at: string | null
  otp_verified: boolean
  otp_pending: boolean
  body_hash: string | null
}

type Step = 'review' | 'verify' | 'sign'

export default function SignPage() {
  const router = useRouter()
  const token = typeof router.query.token === 'string' ? router.query.token : ''
  const [contract, setContract] = useState<PublicContract | null>(null)
  const [state, setState] = useState<'loading' | 'invalid' | 'ready' | 'error'>('loading')
  const [step, setStep] = useState<Step>('review')
  const [code, setCode] = useState('')
  const [codeSent, setCodeSent] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [method, setMethod] = useState<'draw' | 'type'>('draw')
  const [typed, setTyped] = useState('')
  const [padEmpty, setPadEmpty] = useState(true)
  const [consent, setConsent] = useState(false)
  const [declineOpen, setDeclineOpen] = useState(false)
  const [reason, setReason] = useState('')
  const pad = useRef<SignaturePadHandle | null>(null)
  const drawn = useRef<string | null>(null) // kept while the number is confirmed again

  // Before the contract is there (or when the link is dead): the reader's own language.
  const [own, setOwn] = useState<keyof typeof dict>('en')
  useEffect(() => { setOwn((['ar', 'fr', 'tr'] as const).find(l => navigator.language?.startsWith(l)) || 'en') }, [])
  const lang = contract?.language || own
  const dir = lang === 'ar' ? 'rtl' : 'ltr'
  const t = (k: keyof typeof dict.en, vars?: Record<string, string>) => translate(dict, lang, k, vars)

  useEffect(() => {
    if (!token) return
    axios.get(`/api/public/contracts/${token}`).then(r => {
      const c: PublicContract = r.data.contract
      setContract(c)
      setName(c.signer_name || '')
      setTyped(c.signer_name || '')
      if (c.otp_verified) setStep('sign')
      setState('ready')
    }).catch(e => setState(e?.response?.status === 404 ? 'invalid' : 'error'))
  }, [token])

  // The page speaks the contract's language, whatever the visitor's app language is.
  useEffect(() => {
    if (!contract) return
    document.documentElement.lang = contract.language
    document.documentElement.dir = dir
  }, [contract, dir])

  const call = async (action: string, body: Record<string, unknown> = {}) => {
    setBusy(action); setErr(null)
    try {
      const r = await axios.post(`/api/public/contracts/${token}`, { action, ...body })
      if (r.data.contract) setContract(r.data.contract)
      return true
    } catch (e) {
      const c = (e as { response?: { data?: { code?: string } } })?.response?.data?.code || 'generic'
      const key = `err_${c}` as keyof typeof dict.en
      setErr(dict.en[key] ? t(key) : t('err_generic'))
      // The confirmation lasts 30 minutes: ask for a new code; what was typed stays.
      if (c === 'otp_required') {
        setContract(p => p && { ...p, otp_verified: false, otp_pending: false }); setCodeSent(false); setCode(''); setStep('verify')
      }
      return false
    } finally { setBusy(null) }
  }

  const sendCode = async () => { if (await call('otp')) { setCodeSent(true); setCode('') } }
  const verify = async () => { if (await call('verify', { code })) setStep('sign') }
  const sign = async () => {
    const signature = method === 'draw' ? pad.current?.toPng() : null
    if (name.trim().length < 2) { setErr(t('err_name_required')); return }
    if ((method === 'draw' && !signature) || (method === 'type' && typed.trim().length < 2)) { setErr(t('err_signature_required')); return }
    drawn.current = method === 'draw' ? signature || null : null
    await call('sign', { name: name.trim(), method, signature, typed: typed.trim(), consent })
  }
  const decline = async () => { if (await call('decline', { reason: reason.trim() || undefined })) setDeclineOpen(false) }

  const fmtDate = (v: string | null) => {
    if (!v) return ''
    try { return new Intl.DateTimeFormat(localeFor(lang), { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(v)) } catch { return v }
  }

  const final = contract && ['signed', 'declined', 'expired', 'void'].includes(contract.status) ? contract.status : null
  const steps: Step[] = ['review', 'verify', 'sign']

  return (
    <div dir={dir} lang={lang} className="min-h-screen bg-canvas text-ink">
      <Head>
        <title>{contract ? `${contract.title} · ${t('page_title')}` : t('page_title')}</title>
        <meta name="robots" content="noindex, nofollow" />
        <meta name="referrer" content="no-referrer" />
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
      </Head>

      <main className="mx-auto flex w-full max-w-2xl flex-col gap-4 px-4 pb-16 pt-6 sm:pt-10">
        {state === 'loading' && <div className="flex min-h-[60vh] items-center justify-center"><Spinner className="h-7 w-7 text-brand-teal" /></div>}

        {(state === 'invalid' || state === 'error') && (
          <Final icon={state === 'invalid' ? LinkSlashIcon : ExclamationTriangleIcon} tone="danger"
            title={state === 'invalid' ? t('invalid_title') : t('err_generic')} desc={state === 'invalid' ? t('invalid_desc') : ''} />
        )}

        {state === 'ready' && contract && (
          <>
            <header className="flex items-center gap-3">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-brand-gradient text-lg font-bold text-[#04282C]" aria-hidden="true">
                {Array.from(contract.business.trim())[0] || '•'}
              </span>
              <div className="min-w-0">
                <p className="truncate font-semibold text-ink">{contract.business}</p>
                <p className="text-xs text-muted">{t('asks')}</p>
              </div>
            </header>

            {final === 'signed' ? <Final icon={CheckBadgeIcon} tone="success" title={t('done_title')} desc={t('done_desc', { business: contract.business })} extra={contract.signed_at ? fmtDate(contract.signed_at) : undefined} />
              : final === 'declined' ? <Final icon={XCircleIcon} tone="danger" title={t('declined_title')} desc={t('declined_desc', { business: contract.business })} />
              : final === 'expired' ? <Final icon={ClockIcon} tone="warning" title={t('expired_title')} desc={t('expired_desc', { business: contract.business })} />
              : final === 'void' ? <Final icon={LinkSlashIcon} tone="danger" title={t('invalid_title')} desc={t('invalid_desc')} />
              : (
                <>
                  <ol className="grid grid-cols-3 gap-2" aria-label={t('page_title')}>
                    {steps.map((s, i) => {
                      const idx = steps.indexOf(step)
                      const done = i < idx, current = i === idx
                      return (
                        <li key={s} className={cn('flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-medium',
                          current ? 'border-brand-teal bg-surface text-ink shadow-sm' : done ? 'border-transparent bg-success-bg text-success' : 'border-line bg-surface-2 text-muted')}
                          aria-current={current ? 'step' : undefined}>
                          <span className={cn('flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px]', current ? 'bg-brand-gradient text-[#04282C]' : done ? 'bg-success text-surface' : 'bg-surface-3')}>
                            {done ? <CheckCircleIcon className="h-4 w-4" aria-hidden="true" /> : i + 1}
                          </span>
                          <span className="truncate">{t(`step_${s}` as 'step_review')}</span>
                        </li>
                      )
                    })}
                  </ol>

                  {step === 'review' && (
                    <section className="overflow-hidden rounded-panel border border-line bg-surface shadow-sm">
                      <div className="flex items-start gap-3 border-b border-line-soft px-5 py-4">
                        <DocumentTextIcon className="mt-0.5 h-5 w-5 shrink-0 text-brand-teal" aria-hidden="true" />
                        <div className="min-w-0">
                          <h1 className="text-lg font-bold leading-snug text-ink">{contract.title}</h1>
                          {contract.expires_at && <p className="mt-0.5 text-xs text-muted">{t('expires', { date: fmtDate(contract.expires_at) })}</p>}
                        </div>
                      </div>
                      <div className="max-h-[55vh] overflow-y-auto whitespace-pre-wrap break-words px-5 py-4 text-[15px] leading-8 text-body" style={{ unicodeBidi: 'plaintext' }} tabIndex={0}>{contract.body}</div>
                      {contract.body_hash && (
                        <div className="flex items-start gap-2 border-t border-line-soft bg-surface-2 px-5 py-3 text-[11px] text-muted">
                          <FingerPrintIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
                          <span className="min-w-0"><span className="block">{t('fingerprint')}</span><span className="block break-all font-mono" dir="ltr">{contract.body_hash}</span></span>
                        </div>
                      )}
                    </section>
                  )}

                  {step === 'verify' && (
                    <section className="flex flex-col gap-4 rounded-panel border border-line bg-surface p-5 shadow-sm">
                      <div className="flex items-start gap-3">
                        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-chip text-brand-ink"><ShieldCheckIcon className="h-5 w-5" aria-hidden="true" /></span>
                        <div>
                          <h2 className="font-semibold text-ink">{t('verify_title')}</h2>
                          <p className="mt-0.5 text-sm text-muted">{t('verify_desc', { phone: '⁦' + contract.phone_masked + '⁩' })}</p>
                        </div>
                      </div>
                      {codeSent || contract.otp_pending ? (
                        <form className="flex flex-col gap-3" onSubmit={e => { e.preventDefault(); if (code.length === 6) verify() }}>
                          {codeSent && <p className="text-xs text-success">{t('code_sent')}</p>}
                          <label className="text-sm font-medium text-ink" htmlFor="otp">{t('code_label')}</label>
                          <Input id="otp" dir="ltr" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} autoFocus
                            onChange={e => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} className="text-center font-mono text-2xl tracking-[0.5em]" size="lg" />
                          <Button type="submit" size="lg" fullWidth loading={busy === 'verify'} disabled={code.length !== 6}>{t('verify')}</Button>
                          <Button type="button" variant="ghost" size="sm" loading={busy === 'otp'} onClick={sendCode}>{t('resend_code')}</Button>
                        </form>
                      ) : (
                        <Button size="lg" fullWidth loading={busy === 'otp'} onClick={sendCode}>{t('send_code')}</Button>
                      )}
                    </section>
                  )}

                  {step === 'sign' && (
                    <section className="flex flex-col gap-4 rounded-panel border border-line bg-surface p-5 shadow-sm">
                      <div className="flex items-center justify-between gap-2">
                        <h2 className="flex items-center gap-2 font-semibold text-ink"><PencilIcon className="h-5 w-5 text-brand-teal" aria-hidden="true" />{t('sign_title')}</h2>
                        <span className="inline-flex items-center gap-1 rounded-full bg-success-bg px-2 py-0.5 text-[11px] font-medium text-success"><ShieldCheckIcon className="h-3.5 w-3.5" aria-hidden="true" />{t('verified')}</span>
                      </div>
                      <div>
                        <label className="mb-1.5 block text-sm font-medium text-ink" htmlFor="signer">{t('full_name')}</label>
                        <Input id="signer" value={name} maxLength={120} autoComplete="name" onChange={e => { setName(e.target.value); if (!typed || typed === name) setTyped(e.target.value) }} />
                      </div>
                      <div className="inline-flex w-full rounded-xl bg-surface-2 p-1" role="tablist" aria-label={t('sign_title')}>
                        {(['draw', 'type'] as const).map(m => (
                          <button key={m} type="button" role="tab" aria-selected={method === m} onClick={() => setMethod(m)}
                            className={cn('flex-1 rounded-lg px-3 py-2 text-sm font-medium transition', method === m ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink')}>
                            {t(m === 'draw' ? 'method_draw' : 'method_type')}
                          </button>
                        ))}
                      </div>
                      {method === 'draw' ? (
                        <div>
                          <div className="relative overflow-hidden rounded-xl border-2 border-dashed border-line-strong bg-white">
                            <SignaturePad ref={pad} initial={drawn.current} onChange={setPadEmpty} className="block h-44 w-full cursor-crosshair" ariaLabel={t('draw_hint')} />
                            <span className="pointer-events-none absolute inset-x-6 bottom-8 border-b border-slate-300" aria-hidden="true" />
                            {padEmpty && <span className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-slate-400">{t('draw_hint')}</span>}
                          </div>
                          <div className="mt-1.5 flex justify-end"><Button size="xs" variant="ghost" onClick={() => { drawn.current = null; pad.current?.clear() }}>{t('clear')}</Button></div>
                        </div>
                      ) : (
                        <div className="flex flex-col gap-2">
                          <Input value={typed} maxLength={120} placeholder={t('type_ph')} onChange={e => setTyped(e.target.value)} aria-label={t('type_ph')} />
                          <div className="flex h-28 items-center justify-center overflow-hidden rounded-xl border border-line bg-white px-4">
                            <span className="truncate text-[38px] text-[#0b2a5b]" style={{ fontFamily: '"Segoe Script","Brush Script MT","Snell Roundhand","Apple Chancery","Lucida Handwriting",cursive', fontStyle: 'italic' }}>{typed || ' '}</span>
                          </div>
                        </div>
                      )}
                      <Checkbox checked={consent} onChange={e => setConsent(e.target.checked)} label={<span className="text-[13px] leading-relaxed text-body">{t('consent')}</span>} />
                      <Button size="lg" fullWidth icon={LockClosedIcon} loading={busy === 'sign'} disabled={!consent || name.trim().length < 2} onClick={sign}>{t('sign')}</Button>
                    </section>
                  )}

                  {err && <p role="alert" className="rounded-xl bg-danger-bg px-4 py-3 text-sm text-danger">{err}</p>}

                  <div className="sticky bottom-0 -mx-4 flex flex-col gap-2 border-t border-line bg-canvas/95 px-4 py-3 backdrop-blur sm:static sm:mx-0 sm:border-0 sm:bg-transparent sm:p-0">
                    {step === 'review' && <Button size="lg" fullWidth onClick={() => { setErr(null); setStep(contract.otp_verified ? 'sign' : 'verify') }}>{t('continue')}</Button>}
                    <div className="flex items-center justify-between">
                      {step !== 'review' ? <Button variant="ghost" size="sm" onClick={() => { setErr(null); setStep(step === 'sign' ? 'review' : 'review') }}>{t('back')}</Button> : <span />}
                      <Button variant="ghost" size="sm" className="text-danger" onClick={() => setDeclineOpen(true)}>{t('decline')}</Button>
                    </div>
                  </div>
                </>
              )}
            <p className="mt-2 flex items-center justify-center gap-1.5 text-center text-[11px] text-muted"><LockClosedIcon className="h-3.5 w-3.5" aria-hidden="true" />{t('secured')}</p>
          </>
        )}
      </main>

      <Modal open={declineOpen} onClose={() => setDeclineOpen(false)} size="sm" icon={XCircleIcon} title={t('decline_title')}
        footer={<>
          <Button variant="secondary" onClick={() => setDeclineOpen(false)}>{t('cancel')}</Button>
          <Button variant="danger" loading={busy === 'decline'} onClick={decline}>{t('decline_confirm')}</Button>
        </>}>
        <div dir={dir}>
          <label className="mb-1.5 block text-sm font-medium text-ink" htmlFor="reason">{t('decline_reason')}</label>
          <Textarea id="reason" rows={3} maxLength={500} value={reason} onChange={e => setReason(e.target.value)} />
        </div>
      </Modal>
    </div>
  )
}

function Final({ icon: Icon, tone, title, desc, extra }: { icon: React.ElementType; tone: 'success' | 'danger' | 'warning'; title: string; desc: string; extra?: string }) {
  const toneCls = tone === 'success' ? 'bg-success-bg text-success' : tone === 'warning' ? 'bg-warning-bg text-warning' : 'bg-danger-bg text-danger'
  return (
    <section className="flex flex-col items-center gap-3 rounded-panel border border-line bg-surface px-6 py-12 text-center shadow-sm">
      <span className={cn('flex h-16 w-16 items-center justify-center rounded-full', toneCls)}><Icon className="h-8 w-8" aria-hidden="true" /></span>
      <h1 className="text-xl font-bold text-ink">{title}</h1>
      {desc && <p className="max-w-md text-sm leading-relaxed text-muted">{desc}</p>}
      {extra && <p className="text-xs text-muted tabular">{extra}</p>}
    </section>
  )
}
