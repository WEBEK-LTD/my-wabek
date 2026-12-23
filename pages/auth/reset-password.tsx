import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/router'
import axios from 'axios'
import toast from 'react-hot-toast'
import { LockClosedIcon, CheckCircleIcon, ArrowLeftIcon } from '@heroicons/react/24/outline'
import { Button, Field } from '@/components/ui'
import { AuthLayout, AuthHeading } from '@/components/auth/AuthLayout'
import { AuthAlert, PasswordInput, PasswordStrength } from '@/components/auth/AuthParts'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/auth'
import type { MessageKey as AuthCopyKey } from '@/locales/auth'

export default function ResetPasswordPage() {
  const router = useRouter()
  const token = typeof router.query.token === 'string' ? router.query.token : ''
  // A link from an account invitation (sub-account): "set", not "reset".
  const invite = router.query.invite === '1'
  const { t, lang } = useT(messages)
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [errors, setErrors] = useState<{ password?: AuthCopyKey; confirm?: AuthCopyKey }>({})
  const [serverError, setServerError] = useState<{ key: AuthCopyKey; raw?: string } | null>(null)
  const [loading, setLoading] = useState(false)
  const [done, setDone] = useState(false)

  useEffect(() => {
    if (!done) return
    const timer = setTimeout(() => router.push('/auth/login'), 2000)
    return () => clearTimeout(timer)
  }, [done])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const errs: typeof errors = {}
    if (password.length < 8) errs.password = 'err_password_short'
    if (password !== confirm) errs.confirm = 'mismatch'
    setErrors(errs)
    if (Object.keys(errs).length || !token) return
    setLoading(true)
    setServerError(null)
    try {
      await axios.post('/api/auth/reset-password', { token, password })
      setDone(true)
      toast.success(t(invite ? 'rp_invite_toast' : 'rp_toast'))
    } catch (err: any) {
      const msg = String(err?.response?.data?.error || '')
      if (!err?.response) setServerError({ key: 'err_network' })
      else if (/expired|invalid/i.test(msg)) setServerError({ key: invite ? 'rp_invite_expired' : 'rp_expired' })
      else if (err.response.data?.code === 'password_too_short') setErrors({ password: 'err_password_short' })
      else if (err.response.data?.code === 'password_weak') setErrors({ password: 'err_password_weak' })
      else setServerError({ key: 'err_generic', raw: msg || undefined })
    } finally {
      setLoading(false)
    }
  }

  const missingToken = router.isReady && !token

  return (
    <AuthLayout title={t(invite ? 'rp_invite_title' : 'rp_title')}>
      {!done ? (
        <>
          <AuthHeading icon={LockClosedIcon} title={t(invite ? 'rp_invite_title' : 'rp_title')} subtitle={t(invite ? 'rp_invite_subtitle' : 'rp_subtitle')} />
          {missingToken && (
            <AuthAlert tone="warning" className="mb-5">
              {t('rp_missing_token')}{' '}
              <Link href="/auth/forgot-password" className="font-semibold text-inherit underline underline-offset-4">{t('rp_request_new')}</Link>
            </AuthAlert>
          )}
          <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
            <div>
              <Field label={t('new_password')} error={errors.password ? t(errors.password) : undefined}>
                <PasswordInput autoComplete="new-password" autoFocus placeholder={t('new_password_ph')} value={password}
                  onChange={e => { setPassword(e.target.value); setErrors(x => ({ ...x, password: undefined })) }} />
              </Field>
              <PasswordStrength password={password} />
            </div>
            <Field label={t('confirm_password')} error={errors.confirm ? t(errors.confirm) : (confirm && password !== confirm ? t('mismatch') : undefined)}>
              <PasswordInput autoComplete="new-password" placeholder={t('confirm_ph')} value={confirm}
                onChange={e => { setConfirm(e.target.value); setErrors(x => ({ ...x, confirm: undefined })) }} />
            </Field>
            {serverError && (
              <AuthAlert tone="danger">
                {(lang === 'en' && serverError.raw) || t(serverError.key)}{' '}
                {(serverError.key === 'rp_expired' || serverError.key === 'rp_invite_expired') && (
                  <Link href="/auth/forgot-password" className="font-semibold text-inherit underline underline-offset-4">{t('rp_request_new')}</Link>
                )}
              </AuthAlert>
            )}
            <Button type="submit" size="lg" fullWidth loading={loading} disabled={!token}>
              {loading ? t('rp_saving') : t(invite ? 'rp_invite_save' : 'rp_save')}
            </Button>
          </form>
        </>
      ) : (
        <div className="flex flex-col items-center text-center" role="status">
          <span className="mb-5 flex h-16 w-16 items-center justify-center rounded-[22px] bg-brand-gradient text-[#04282C] shadow-glow">
            <CheckCircleIcon className="h-8 w-8" aria-hidden="true" />
          </span>
          <h1 className="text-[26px] font-bold text-ink">{t(invite ? 'rp_invite_done_title' : 'rp_done_title')}</h1>
          <p className="mt-3 text-[15px] leading-relaxed text-muted">{t(invite ? 'rp_invite_done_body' : 'rp_done_body')}</p>
          <Button href="/auth/login" className="mt-6">{t('go_to_login')}</Button>
        </div>
      )}

      {!done && (
        <Link href="/auth/login" className="mt-8 flex items-center justify-center gap-2 text-sm font-medium text-muted hover:text-ink">
          <ArrowLeftIcon className="h-4 w-4 rtl:rotate-180" aria-hidden="true" />
          {t('back_to_login')}
        </Link>
      )}
    </AuthLayout>
  )
}
