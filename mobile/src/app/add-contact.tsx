import React, { useState } from 'react'
import { ScrollView } from 'react-native'
import { router } from 'expo-router'
import { useI18n } from '@/i18n'
import { api, ApiError } from '@/lib/api'
import { cleanEmail, fullPhone, isEmail } from '@/lib/contact-input'
import { useErrorText } from '@/lib/useApi'
import { C } from '@/lib/theme'
import { Btn, Field, Screen, T, TopBar, useToast } from '@/components/ui'

export default function AddContact() {
  const { t } = useI18n()
  const toast = useToast()
  const errText = useErrorText()
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [errors, setErrors] = useState<{ phone?: string; email?: string; form?: string }>({})

  const save = async () => {
    const digits = fullPhone(phone)
    const mail = cleanEmail(email)
    const phoneOk = !!digits
    const mailOk = !mail || isEmail(mail)
    setErrors({ phone: phoneOk ? undefined : t('err_invalid_phone'), email: mailOk ? undefined : t('err_email') })
    if (!phoneOk || !mailOk) return
    setBusy(true)
    try {
      await api('/api/contacts', { method: 'POST', body: { phone: digits, name: name.trim() || undefined, email: mail || undefined } })
      // Nothing can be sent yet without a connected number: say what is missing.
      const none = await api<{ limited?: boolean; instances?: unknown[] }>('/api/whatsapp/instances').then(r => !r.limited && r.instances?.length === 0, () => false)
      toast(t(none ? 'contact_saved_no_number' : 'contact_saved'))
      router.back()
    } catch (e) {
      const field = e instanceof ApiError ? e.data.field : null
      setErrors({ [field === 'phone' || field === 'email' ? field : 'form']: errText(e) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Screen>
      <TopBar title={t('add_contact')} />
      <ScrollView contentContainerStyle={{ padding: 18, gap: 14 }} keyboardShouldPersistTaps="handled">
        <Field label={t('contact_name')} icon="user" value={name} onChangeText={setName} autoComplete="name" maxLength={200} />
        <Field label={t('contact_phone')} icon="whatsapp" value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder="+966 50 123 4567" ltr error={errors.phone} />
        <Field label={`${t('email')} (${t('optional')})`} icon="mail" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} ltr error={errors.email} />
        {errors.form ? <T size={13} color={C.danger}>{errors.form}</T> : null}
        <Btn title={t('save')} variant="teal" onPress={save} loading={busy} />
      </ScrollView>
    </Screen>
  )
}
