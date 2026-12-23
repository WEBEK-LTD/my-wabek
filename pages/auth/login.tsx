import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/router'
import axios from 'axios'
import toast from 'react-hot-toast'
import { EnvelopeIcon, ShieldCheckIcon, ArrowLeftIcon } from '@heroicons/react/24/outline'
import { Button, Field, Input, Checkbox } from '@/components/ui'
import { useAuthStore } from '@/lib/store'
import { useWhiteLabel } from '@/hooks/useWhiteLabel'
import { AuthLayout, AuthHeading } from '@/components/auth/AuthLayout'
import {
  AuthAlert, AuthDivider, AuthErrorAlert, OAuthButtons, OtpCodeInput, PasswordInput, useCooldown, useRedirectIfSignedIn,
} from '@/components/auth/AuthParts'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/auth'
import type { MessageKey as AuthCopyKey } from '@/locales/auth'
import {
  describeAuthError, describeQueryError, safeRedirect, validateEmail,
} from '@/components/auth/session'
import type { AuthErrorView } from '@/components/auth/session'
import { LoginSso } from '@/components/governance/LoginSso'

type Step = 'form' | 'otp'
type Purpose = 'login' | 'registration'
/** How the sign-in that asked for a code started: password form, a provider, or a magic link. */
type Via = 'password' | 'google' | 'facebook' | 'github' | 'magic'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const PROVIDER_VIA: readonly Via[] = ['google', 'facebook', 'github']

const RESEND_SECONDS = 30

export default function LoginPage() {
  const router = useRouter()
  const redirectTo = safeRedirect(router.query.redirect)
  const { setUser, setToken } = useAuthStore()
  const { brandName } = useWhiteLabel()
  const brand = brandName || 'WABEK'
  const { t } = useT(messages)

  const [form, setForm] = useState({ email: '', password: '' })
  const [fieldErrors, setFieldErrors] = useState<{ email?: AuthCopyKey; password?: AuthCopyKey }>({})
  const [error, setError] = useState<AuthErrorView | null>(null)
  const [loading, setLoading] = useState(false)

  const [step, setStep] = useState<Step>('form')
  const [purpose, setPurpose] = useState<Purpose>('login')
  const [pendingUserId, setPendingUserId] = useState('')
  const [method, setMethod] = useState<'whatsapp' | 'email' | null>(null)
  const [pendingPhone, setPendingPhone] = useState('')
  const [pendingEmail, setPendingEmail] = useState('')
  const [otp, setOtp] = useState('')
  const [otpError, setOtpError] = useState<AuthErrorView | null>(null)
  const [trustDevice, setTrustDevice] = useState(false)
  const [resendLeft, setResendLeft] = useCooldown(0)
  const [via, setVia] = useState<Via>('password')
  const [notSent, setNotSent] = useState(false)

  const queryError = describeQueryError(router.query.error)

  // Two-step verification after Google / Facebook / GitHub or a magic link:
  // the server sent the code and sent the browser here (?otp=<user id>&m=&via=).
  const otpUser = typeof router.query.otp === 'string' && UUID_RE.test(router.query.otp) ? router.query.otp : ''
  // Already signed in → go straight on (not while a code is being entered).
  const checkingSession = useRedirectIfSignedIn(redirectTo, router.isReady && !otpUser)

  useEffect(() => {
    if (!router.isReady || !otpUser) return
    const m = router.query.m === 'email' || router.query.m === 'whatsapp' ? router.query.m : null
    const v = String(router.query.via || '')
    startOtp({ userId: otpUser, purpose: 'login', method: m, via: ([...PROVIDER_VIA, 'magic'] as string[]).includes(v) ? v as Via : 'magic' })
  }, [router.isReady, otpUser])

  useEffect(() => { setError(null) }, [form.email, form.password])

  const finish = (data: any) => {
    setUser(data.user)
    // In-memory only; the HttpOnly cookie set by the server is the session.
    setToken(data.token || null)
    router.push(redirectTo)
    // Load the full profile (language, team role…) in the background.
    useAuthStore.getState().fetchMe().catch(() => {})
  }

  const startOtp = (opts: { userId: string; purpose: Purpose; method?: 'whatsapp' | 'email' | null; phone?: string; email?: string; via?: Via; sent?: boolean }) => {
    setPendingUserId(opts.userId)
    setPurpose(opts.purpose)
    setMethod(opts.method ?? null)
    setPendingPhone(opts.phone || '')
    setPendingEmail(opts.email || '')
    setVia(opts.via || 'password')
    setNotSent(opts.sent === false)
    setOtp('')
    setOtpError(null)
    setStep('otp')
    setResendLeft(opts.sent === false ? 0 : RESEND_SECONDS)
  }

  // A new code: the password form signs in again; a provider sign-in starts
  // over with that provider (it sends a fresh code); a magic link can't be
  // reused, so the server sends one on the strength of the short-lived permit
  // it gave this browser with the link (same per-account limit).
  const resendCode = () => {
    if ((PROVIDER_VIA as string[]).includes(via)) {
      window.location.href = `/api/auth/oauth/${via}${redirectTo !== '/dashboard' ? `?redirect=${encodeURIComponent(redirectTo)}` : ''}`
      return
    }
    if (via === 'magic') { resendWithPermit(); return }
    submitLogin(true)
  }

  // The WhatsApp number may be lost or wrong: the same code step, by email.
  const codeByEmail = () => { if (via === 'password') submitLogin(true, true); else resendWithPermit('email') }

  const resendWithPermit = async (by?: 'email') => {
    setLoading(true)
    setOtpError(null)
    try {
      const { data } = await axios.post('/api/auth/resend-otp', { userId: pendingUserId, purpose: 'login', ...(by ? { by } : {}) })
      if (data?.method === 'email' || data?.method === 'whatsapp') setMethod(data.method)
      setPendingPhone(data?.phone || '')
      setPendingEmail(data?.email || '')
      setNotSent(false)
      setOtp('')
      setResendLeft(RESEND_SECONDS)
      toast.success(t('code_resent'))
    } catch (e: any) {
      setOtpError(describeAuthError(e))
    } finally { setLoading(false) }
  }

  const submitLogin = async (resend = false, byEmail = false) => {
    if (!resend) {
      const errs: typeof fieldErrors = {}
      const e1 = validateEmail(form.email)
      if (e1) errs.email = e1
      if (!form.password) errs.password = 'err_password_required'
      setFieldErrors(errs)
      if (Object.keys(errs).length) return
    }
    setLoading(true)
    setError(null)
    try {
      const { data } = await axios.post('/api/auth/login', {
        ...form,
        email: form.email.trim(),
        ...(byEmail ? { code_by: 'email' } : {}),
      })
      if (data.requiresOtp) {
        startOtp({ userId: data.userId, purpose: 'login', method: data.method, phone: data.phone, email: data.email })
        toast.success(resend ? t('code_resent') : data.method === 'email' ? t('otp_sent_email') : t('otp_sent_whatsapp'))
      } else if (data.requiresVerification) {
        startOtp({ userId: data.userId, purpose: 'registration' })
      } else if (data.success) {
        finish(data)
      }
    } catch (e: any) {
      const d = e?.response?.data
      if (e?.response?.status === 403 && d?.requiresVerification && d?.userId) {
        // Email not verified yet: the server emails a code unless its send
        // limit was reached (codeSent false) — only then say one is coming.
        const sent = d.codeSent !== false
        startOtp({ userId: d.userId, purpose: 'registration', method: 'email', email: d.email, sent })
        if (resend && sent) toast.success(t('code_resent'))
      } else if (step === 'otp') {
        setOtpError(describeAuthError(e))
      } else {
        setError(describeAuthError(e))
      }
    } finally { setLoading(false) }
  }

  const verifyOtp = async (code = otp) => {
    if (loading) return
    if (code.length !== 6) { setOtpError({ body: 'err_otp_length', tone: 'danger' }); return }
    setLoading(true)
    setOtpError(null)
    try {
      const { data } = await axios.post('/api/auth/verify-otp', {
        userId: pendingUserId,
        otp: code,
        purpose,
        // The server keeps the device in an HttpOnly cookie.
        trustDevice: purpose === 'login' && trustDevice,
      })
      toast.success(t('welcome_toast'))
      finish(data)
    } catch (e: any) {
      setOtpError(describeAuthError(e))
      setOtp('')
    } finally { setLoading(false) }
  }

  const backToForm = () => {
    setStep('form'); setOtp(''); setOtpError(null)
    // Leave the provider/magic-link code step for the plain form.
    if (otpUser) router.replace(redirectTo !== '/dashboard' ? `/auth/login?redirect=${encodeURIComponent(redirectTo)}` : '/auth/login', undefined, { shallow: true })
  }

  if (checkingSession && step === 'form') {
    return <AuthLayout title={t('login_title')}><div className="min-h-[420px]" aria-busy="true" /></AuthLayout>
  }

  const sentLine = method === 'email' ? t('otp_sent_email') : method === 'whatsapp' ? t('otp_sent_whatsapp') : t('otp_sent_generic')
  const sentTo = method === 'email' ? pendingEmail : pendingPhone

  return (
    <AuthLayout title={t('login_title')}>
      {step === 'form' ? (
        <>
          <AuthHeading title={t('login_title')} subtitle={t('login_subtitle', { brand })} />

          {queryError && <AuthErrorAlert error={queryError} className="mb-5" />}

          <OAuthButtons providers={['google', 'facebook', 'github']} redirect={redirectTo} />
          <AuthDivider>{t('or_email')}</AuthDivider>

          <form onSubmit={e => { e.preventDefault(); submitLogin() }} noValidate className="flex flex-col gap-4">
            <Field label={t('email')} error={fieldErrors.email ? t(fieldErrors.email) : undefined}>
              <div dir="ltr">
                <Input
                  type="email" inputMode="email" autoComplete="email" autoFocus
                  icon={EnvelopeIcon} placeholder={t('email_ph')}
                  value={form.email}
                  onChange={e => { setForm(d => ({ ...d, email: e.target.value })); setFieldErrors(f => ({ ...f, email: undefined })) }}
                />
              </div>
            </Field>
            <Field
              label={t('password')}
              error={fieldErrors.password ? t(fieldErrors.password) : undefined}
              labelAction={<Link href="/auth/forgot-password" className="font-medium text-link hover:text-link-hover">{t('forgot')}</Link>}
            >
              <PasswordInput
                autoComplete="current-password" placeholder={t('password_ph')}
                value={form.password}
                onChange={e => { setForm(d => ({ ...d, password: e.target.value })); setFieldErrors(f => ({ ...f, password: undefined })) }}
              />
            </Field>

            <AuthErrorAlert error={error} />

            <Button type="submit" size="lg" fullWidth loading={loading} className="mt-1">
              {loading ? t('signing_in') : t('sign_in')}
            </Button>
          </form>

          <LoginSso redirect={redirectTo} ipBlocked={error?.body === 'err_ip_blocked'} />

          <p className="mt-7 text-center text-sm text-muted">
            {t('no_account', { brand })}{' '}
            <Link href={redirectTo !== '/dashboard' ? `/auth/register?redirect=${encodeURIComponent(redirectTo)}` : '/auth/register'} className="font-semibold text-link hover:text-link-hover">{t('create_one')}</Link>
          </p>
        </>
      ) : (
        <>
          <AuthHeading
            icon={ShieldCheckIcon}
            title={purpose === 'registration' ? t('otp_title_verify') : t('otp_title_login')}
            subtitle={
              <>
                {sentLine}
                {sentTo && <> <bdi dir="ltr" className="font-semibold text-ink">{sentTo}</bdi></>}
              </>
            }
          />

          {notSent ? (
            <AuthAlert tone="warning" className="mb-5">{t('otp_not_sent')}</AuthAlert>
          ) : purpose === 'registration' && (
            <AuthAlert tone="info" className="mb-5">{t('otp_unverified_note')}</AuthAlert>
          )}

          <form onSubmit={e => { e.preventDefault(); verifyOtp() }} className="flex flex-col gap-5">
            <OtpCodeInput
              value={otp}
              onChange={v => { setOtp(v); setOtpError(null) }}
              onComplete={v => verifyOtp(v)}
              invalid={!!otpError}
              disabled={loading}
              autoFocus
            />
            <AuthErrorAlert error={otpError} />

            {purpose === 'login' && (
              <Checkbox
                label={t('trust_device')}
                description={t('trust_device_d')}
                checked={trustDevice}
                onChange={e => setTrustDevice(e.target.checked)}
              />
            )}

            <Button type="submit" size="lg" fullWidth loading={loading} disabled={otp.length !== 6}>
              {loading ? t('verifying') : purpose === 'registration' ? t('verify_account') : t('verify_sign_in')}
            </Button>
          </form>

          <div className="mt-6 flex flex-col items-center gap-3 text-sm">
            <p className="text-muted">
              {t('didnt_receive')}{' '}
              {resendLeft > 0 ? (
                <span className="tabular text-muted">{t('resend_in', { s: resendLeft })}</span>
              ) : (
                <button type="button" onClick={resendCode} disabled={loading} className="font-semibold text-link hover:text-link-hover disabled:opacity-60">
                  {(PROVIDER_VIA as string[]).includes(via) ? t('resend_via_provider') : t('resend')}
                </button>
              )}
            </p>
            {purpose === 'login' && method === 'whatsapp' && (
              <button type="button" onClick={codeByEmail} disabled={loading} className="font-semibold text-link hover:text-link-hover disabled:opacity-60">{t('code_by_email')}</button>
            )}
            <button type="button" onClick={backToForm} className="inline-flex items-center gap-1.5 text-muted hover:text-ink">
              <ArrowLeftIcon className="h-4 w-4 rtl:rotate-180" aria-hidden="true" />
              {t('back_to_login')}
            </button>
          </div>
        </>
      )}
    </AuthLayout>
  )
}
