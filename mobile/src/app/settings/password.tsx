import React, { useState } from 'react'
import { ScrollView } from 'react-native'
import { router } from 'expo-router'
import { useI18n } from '@/i18n'
import { useAuth } from '@/lib/auth'
import { api } from '@/lib/api'
import { useErrorText } from '@/lib/useApi'
import { C } from '@/lib/theme'
import { Btn, Field, Screen, T, TopBar, useToast } from '@/components/ui'

export default function Password() {
  const { t } = useI18n()
  const { me, completeSignIn } = useAuth()
  const toast = useToast()
  const errText = useErrorText()
  // Signed up with Google, Facebook or a link: there is no current password, a code by email proves who it is.
  const first = me?.has_password === false
  const [cur, setCur] = useState('')
  const [code, setCode] = useState('')
  const [sent, setSent] = useState(false)
  const [sending, setSending] = useState(false)
  const [next, setNext] = useState('')
  const [again, setAgain] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const sendCode = async () => {
    setError(null)
    setSending(true)
    try {
      await api('/api/settings/password', { method: 'POST', body: { action: 'send_code' } })
      setSent(true)
      toast(t('code_sent_email'))
    } catch (e) {
      setError(errText(e))
    } finally {
      setSending(false)
    }
  }

  const save = async () => {
    setError(null)
    if ((first ? !code : !cur) || !next) return setError(t('err_fill'))
    if (next.length < 8) return setError(t('err_password_short'))
    if (next !== again) return setError(t('err_password_match'))
    setBusy(true)
    try {
      await api('/api/settings/password', { method: 'PUT', body: first ? { email_code: code, new_password: next } : { current_password: cur, new_password: next } })
      // Changing the password revokes every session; get a fresh one for this phone.
      const r = await api<{ token?: string }>('/api/mobile/session', { method: 'POST' }).catch(() => ({ token: undefined }))
      if (r.token) await completeSignIn(r.token)
      toast(t(first ? 'password_set' : 'password_changed'))
      router.back()
    } catch (e) {
      setError(errText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Screen>
      <TopBar title={t(first ? 'set_password' : 'change_password')} />
      <ScrollView contentContainerStyle={{ padding: 18, gap: 14 }} keyboardShouldPersistTaps="handled">
        {first ? (
          <>
            <T size={13.5} color={C.muted}>{t('set_password_sub', { email: me?.email || '' })}</T>
            <Btn title={t(sent ? 'send_code_again' : 'send_code')} icon="mail" variant="outline" size="md" onPress={sendCode} loading={sending} />
            <Field label={t('code')} icon="shieldCheck" value={code} onChangeText={v => setCode(v.replace(/\D/g, '').slice(0, 8))} keyboardType="number-pad" autoComplete="one-time-code" maxLength={8} ltr />
          </>
        ) : <Field label={t('current_password')} icon="lock" value={cur} onChangeText={setCur} secure autoComplete="password" ltr />}
        <Field label={t('new_password')} icon="key" value={next} onChangeText={setNext} secure autoComplete="new-password" hint={t('err_password_short')} ltr />
        <Field label={t('confirm_password')} icon="key" value={again} onChangeText={setAgain} secure autoComplete="new-password" ltr onSubmitEditing={save} />
        {error ? <T size={13} color={C.danger}>{error}</T> : null}
        <Btn title={t('save_changes')} variant="teal" onPress={save} loading={busy} />
      </ScrollView>
    </Screen>
  )
}
