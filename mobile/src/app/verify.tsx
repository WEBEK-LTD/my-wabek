import React, { useEffect, useState } from 'react'
import { Pressable, View } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import { useI18n } from '@/i18n'
import { useAuth } from '@/lib/auth'
import { api, ApiError } from '@/lib/api'
import { useErrorText } from '@/lib/useApi'
import { deviceFingerprint, pendingLogin, pendingRegistration } from '@/lib/device'
import { AuthShell } from '@/components/AuthShell'
import { Btn, Field, T, Toggle, useToast } from '@/components/ui'
import { C } from '@/lib/theme'

/** Seconds before another code can be asked for (same as the website). */
const RESEND_SECONDS = 30

type ResendResult = { codeSent?: boolean; method?: string; email?: string }

export default function Verify() {
  const { t } = useI18n()
  const { completeSignIn } = useAuth()
  const errText = useErrorText()
  const toast = useToast()
  const p = useLocalSearchParams<{ userId: string; purpose?: string; method?: string; phone?: string; email?: string; sent?: string }>()
  const purpose = p.purpose === 'registration' ? 'registration' : 'login'
  const [code, setCode] = useState('')
  const [trust, setTrust] = useState(true)
  const [busy, setBusy] = useState(false)
  const [resending, setResending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notSent, setNotSent] = useState(p.sent === '0')
  const [resendLeft, setResendLeft] = useState(p.sent === '0' ? 0 : RESEND_SECONDS)

  useEffect(() => {
    if (resendLeft <= 0) return
    const id = setTimeout(() => setResendLeft(s => s - 1), 1000)
    return () => clearTimeout(id)
  }, [resendLeft])

  // Asked for by email after a code that went to WhatsApp.
  const [mailTo, setMailTo] = useState<string | null>(null)
  const byEmail = purpose === 'registration' || p.method === 'email' || mailTo !== null
  const sentTo =
    mailTo ? t('verify_sent_email', { email: mailTo })
      : p.method === 'email' && p.email ? t('verify_sent_email', { email: p.email })
      : purpose === 'registration' ? t('verify_sent_email_generic')
        : p.phone ? t('verify_sent_whatsapp', { phone: p.phone })
          : t('verify_sent_generic')

  const submit = async () => {
    setError(null)
    const c = code.replace(/\D/g, '')
    if (c.length < 4) return setError(t('err_code'))
    setBusy(true)
    try {
      const r = await api<{ token?: string }>('/api/auth/verify-otp', {
        method: 'POST',
        auth: false,
        body: { userId: p.userId, otp: c, purpose, trustDevice: purpose === 'login' && trust, deviceFingerprint: await deviceFingerprint() },
      })
      if (!r.token) throw new ApiError(500, 'no token')
      pendingLogin.email = ''
      pendingLogin.password = ''
      Object.assign(pendingRegistration, { name: '', email: '', password: '', phone: '' })
      await completeSignIn(r.token)
      router.replace('/home')
    } catch (e) {
      setError(e instanceof ApiError && e.status === 400 ? (e.code === 'otp_exhausted' ? t('err_code_exhausted') : t('err_code')) : errText(e))
    } finally {
      setBusy(false)
    }
  }

  // The sign-up's verification code: POST /api/auth/resend-otp by account id
  // (works after the app was restarted, no password kept). Servers without
  // that endpoint: post the same sign-up / sign-in again, as before.
  const requestRegistrationCode = async (): Promise<ResendResult> => {
    try {
      return await api<ResendResult>('/api/auth/resend-otp', { method: 'POST', auth: false, body: { userId: p.userId, purpose: 'registration' } })
    } catch (e) {
      if (!(e instanceof ApiError && (e.status === 404 || e.status === 405))) throw e
      if (pendingRegistration.email) return api<ResendResult>('/api/auth/register', { method: 'POST', auth: false, body: pendingRegistration })
      if (pendingLogin.email) return requestLoginCode()
      throw e
    }
  }

  // Two-step sign-in: signing in again sends a new code.
  const requestLoginCode = async (email = mailTo !== null): Promise<ResendResult> => {
    try {
      return await api<ResendResult>('/api/auth/login', { method: 'POST', auth: false, body: { ...pendingLogin, deviceFingerprint: await deviceFingerprint(), ...(email ? { code_by: 'email' } : {}) } })
    } catch (e) {
      // An unverified account answers 403 requiresVerification after emailing a new code.
      if (e instanceof ApiError && e.status === 403 && e.data.requiresVerification) return { codeSent: e.data.codeSent !== false }
      throw e
    }
  }

  const canResend = purpose === 'registration' || !!pendingLogin.email

  const resend = async (email?: boolean) => {
    if (!canResend) {
      router.back()
      return
    }
    setResending(true)
    setError(null)
    try {
      const r = purpose === 'registration' ? await requestRegistrationCode() : await requestLoginCode(email)
      const sent = r.codeSent !== false
      if (r.method === 'email' && purpose === 'login') setMailTo(r.email || '')
      setNotSent(!sent)
      setResendLeft(sent ? RESEND_SECONDS : 0)
      setCode('')
      toast(sent ? t(byEmail || r.method === 'email' ? 'code_sent_email' : 'code_sent') : t('verify_not_sent'), sent ? undefined : 'error')
    } catch (e) {
      if (e instanceof ApiError && e.status === 429) {
        setNotSent(true)
        toast(t('verify_not_sent'), 'error')
      } else toast(errText(e), 'error')
    } finally {
      setResending(false)
    }
  }

  return (
    <AuthShell title={t('verify_title')} subtitle={sentTo}>
      <Field
        label={t('code')}
        icon="shieldCheck"
        value={code}
        onChangeText={v => setCode(v.replace(/\D/g, '').slice(0, 8))}
        keyboardType="number-pad"
        autoComplete="one-time-code"
        textContentType="oneTimeCode"
        maxLength={8}
        ltr
        style={{ fontSize: 22, letterSpacing: 6 }}
        onSubmitEditing={submit}
        autoFocus
      />
      {purpose === 'login' ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <T size={14} style={{ flex: 1 }}>{t('trust_device')}</T>
          <Toggle value={trust} onChange={setTrust} label={t('trust_device')} />
        </View>
      ) : null}
      {notSent ? <T size={13} color={C.danger} accessibilityLiveRegion="polite">{t('verify_not_sent')}</T>
        : purpose === 'registration' ? <T size={12.5} color={C.muted}>{t('verify_reg_note')}</T> : null}
      {error ? <T size={13} color={C.danger} accessibilityLiveRegion="polite">{error}</T> : null}
      <Btn title={t('verify')} variant="teal" onPress={submit} loading={busy} />
      {canResend ? (
        <View style={{ alignItems: 'center', gap: 2 }}>
          <T size={13} color={C.muted}>{t(byEmail ? 'no_code_email' : 'no_code')}</T>
          {resendLeft > 0 ? (
            <T size={13.5} color={C.muted} style={{ padding: 6, fontVariant: ['tabular-nums'] }} accessibilityLiveRegion="polite">{t('resend_in', { s: resendLeft })}</T>
          ) : (
            <Pressable accessibilityRole="button" onPress={() => void resend()} disabled={resending} style={{ padding: 6 }}>
              <T w="semibold" size={13.5} color={C.chipInk}>{resending ? t('loading') : t('new_code')}</T>
            </Pressable>
          )}
          {purpose === 'login' && !byEmail ? (
            <Pressable accessibilityRole="button" onPress={() => void resend(true)} disabled={resending} style={{ padding: 6 }}>
              <T w="semibold" size={13.5} color={C.chipInk}>{t('code_by_email')}</T>
            </Pressable>
          ) : null}
        </View>
      ) : (
        <Pressable accessibilityRole="button" onPress={() => router.back()} style={{ alignSelf: 'center', padding: 6 }}>
          <T w="semibold" size={13.5} color={C.chipInk}>{t('new_code')}</T>
        </Pressable>
      )}
    </AuthShell>
  )
}
