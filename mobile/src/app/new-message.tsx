import React, { useEffect, useState } from 'react'
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, View } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import { useI18n } from '@/i18n'
import { api, ApiError } from '@/lib/api'
import { fullPhone } from '@/lib/contact-input'
import { dialDigits } from '@/lib/digits'
import { useFeatures } from '@/lib/features'
import { useApi, useErrorText } from '@/lib/useApi'
import { C } from '@/lib/theme'
import { chatHref } from '@/lib/inbox/logic'
import { type Instance, instanceName, isCloud, isConnected } from '@/lib/types'
import { Btn, Empty, ErrorView, Field, Loader, Screen, T, TopBar, useToast } from '@/components/ui'
import { Icon } from '@/components/Icon'
import { TemplateSheet } from '@/components/inbox/TemplateSheet'

/** `phone` / `name`: a customer chosen elsewhere (contacts, a chat whose number is gone). */
export default function NewMessage() {
  const p = useLocalSearchParams<{ phone?: string; name?: string }>()
  const { t } = useI18n()
  const toast = useToast()
  const errText = useErrorText()
  const { allowed } = useFeatures()
  const q = useApi<{ instances: Instance[]; limited?: boolean }>('/api/whatsapp/instances')
  const numbers = (q.data?.instances || []).filter(i => isConnected(i.status))
  const [from, setFrom] = useState<string | null>(null)
  const [to, setTo] = useState(dialDigits(p.phone) ? `+${dialDigits(p.phone)}` : '')
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** WhatsApp only takes a template now: the number did not write in the last 24 hours. */
  const [needsTemplate, setNeedsTemplate] = useState(false)
  const [tplOpen, setTplOpen] = useState(false)
  const cloud = isCloud(numbers.find(n => n.id === from))

  useEffect(() => {
    if (!from && numbers.length) setFrom((numbers.find(n => n.is_default) || numbers[0]).id)
  }, [numbers, from])

  const recipient = () => {
    const digits = fullPhone(to)
    if (!digits) setError(t('err_invalid_phone'))
    return digits
  }
  const deliver = async (payload: Record<string, unknown>) => {
    const digits = recipient()
    if (!digits || !from) return false
    setBusy(true)
    try {
      const r = await api<{ contact_id?: string | null; conversation_id?: string | null }>('/api/whatsapp/chat-send', { method: 'POST', body: { instance_id: from, to: digits, ...payload } })
      toast(t('message_sent'))
      router.replace((r.contact_id ? chatHref(r.conversation_id || '', r.contact_id) : '/inbox') as never)
      return true
    } catch (e) {
      if (e instanceof ApiError && (e.code === 'outside_window' || e.message === 'outside_window')) setNeedsTemplate(true)
      setError(errText(e))
      return false
    } finally {
      setBusy(false)
    }
  }
  const send = async () => {
    setError(null)
    if (!recipient()) return
    if (!text.trim() || !from) return setError(t('err_fill'))
    await deliver({ text: text.trim() })
  }
  const chooseTemplate = () => {
    setError(null)
    if (recipient()) setTplOpen(true)
  }

  return (
    <Screen>
      <TopBar title={t('new_message')} subtitle={p.name || undefined} />
      {q.loading && !q.data ? <Loader /> : q.error && !q.data ? <ErrorView message={errText(q.error)} onRetry={q.reload} /> : numbers.length === 0 ? (
        // A member who may not connect numbers is not sent to the screen that does.
        q.data?.limited || !allowed('numbers', 'edit')
          ? <Empty icon="phone" title={t('no_numbers_member')} subtitle={t('no_numbers_member_sub')} />
          : <Empty icon="phone" title={t('no_numbers_title')} subtitle={t('no_numbers_sub')} action={{ label: t('add_number'), onPress: () => router.replace('/numbers/add') }} />
      ) : (
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView contentContainerStyle={{ padding: 18, gap: 14 }} keyboardShouldPersistTaps="handled">
            <T w="semibold" size={13}>{t('from_number')}</T>
            <View style={{ gap: 8 }}>
              {numbers.map(n => {
                const on = n.id === from
                return (
                  <Pressable key={n.id} accessibilityRole="radio" accessibilityState={{ checked: on }} onPress={() => { setFrom(n.id); setNeedsTemplate(false); setError(null) }} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: 16, borderWidth: on ? 1.5 : 1, borderColor: on ? C.teal : C.line, backgroundColor: C.surface }}>
                    <Icon name={isCloud(n) ? 'cloud' : 'phone'} size={18} color={on ? C.teal : C.muted} />
                    <T size={14.5} style={{ flex: 1 }} numberOfLines={1}>{instanceName(n, t('pending_name'))}</T>
                    <T size={12} color={C.muted}>{isCloud(n) ? t('type_cloud') : t('type_web')}</T>
                  </Pressable>
                )
              })}
            </View>
            <Field label={t('to_number')} icon="whatsapp" value={to} onChangeText={v => { setTo(v); setNeedsTemplate(false) }} keyboardType="phone-pad" placeholder="+966 50 123 4567" ltr />
            {cloud ? (
              <View style={{ padding: 12, borderRadius: 16, backgroundColor: needsTemplate ? C.warningBg : C.surface, borderWidth: 1, borderColor: needsTemplate ? C.warningBg : C.line, gap: 10 }}>
                <T size={13} color={needsTemplate ? C.warning : C.muted}>{t('new_message_template')}</T>
                <Btn title={t('send_template')} icon="template" size="sm" variant={needsTemplate ? 'dark' : 'outline'} onPress={chooseTemplate} style={{ alignSelf: 'flex-start' }} />
              </View>
            ) : null}
            <Field label={t('message')} value={text} onChangeText={setText} multiline style={{ minHeight: 120, textAlignVertical: 'top', paddingTop: 14 }} />
            {error ? <T size={13} color={C.danger} accessibilityLiveRegion="polite">{error}</T> : null}
            <Btn title={t('send')} icon="send" variant="teal" onPress={send} loading={busy} />
          </ScrollView>
        </KeyboardAvoidingView>
      )}
      {tplOpen && from ? <TemplateSheet instanceId={from} onClose={() => setTplOpen(false)} onSend={async template => { if (!(await deliver({ template }))) setTplOpen(false) }} /> : null}
    </Screen>
  )
}
