import React, { useState } from 'react'
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, View } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import { useI18n, type Key } from '@/i18n'
import { api } from '@/lib/api'
import { useApi, useErrorText } from '@/lib/useApi'
import { C } from '@/lib/theme'
import { PRIORITIES, eveningAhead, presetTime, type CrmPerson, type Preset } from '@/lib/crm'
import { Btn, Field, Screen, T, TopBar, useToast } from '@/components/ui'

type Due = 'none' | Preset

function Pills<K extends string>({ items, value, onChange, label }: { items: { key: K; label: string }[]; value: K; onChange: (k: K) => void; label: string }) {
  return (
    <View style={{ gap: 8 }}>
      <T w="semibold" size={13}>{label}</T>
      <View accessibilityRole="radiogroup" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {items.map(it => {
          const on = it.key === value
          return (
            <Pressable key={it.key} accessibilityRole="radio" accessibilityState={{ selected: on }} onPress={() => onChange(it.key)}
              style={{ height: 38, paddingHorizontal: 14, borderRadius: 12, justifyContent: 'center', backgroundColor: on ? C.deep : C.surface, borderWidth: on ? 0 : 1, borderColor: C.line }}>
              <T w={on ? 'semibold' : 'medium'} size={13} color={on ? C.onDeep : C.ink}>{it.label}</T>
            </Pressable>
          )
        })}
      </View>
    </View>
  )
}

/** New task: title, details, due date (quick picks), priority, assignee. ?contact_id&contact_name link it to a customer. */
export default function TaskNew() {
  const { t } = useI18n()
  const toast = useToast()
  const errText = useErrorText()
  const params = useLocalSearchParams<{ contact_id?: string; contact_name?: string; conversation_id?: string }>()
  const people = useApi<{ people: CrmPerson[]; me: string }>('/api/crm/people')
  const [title, setTitle] = useState('')
  const [details, setDetails] = useState('')
  const [due, setDue] = useState<Due>('tomorrow')
  const [priority, setPriority] = useState<string>('normal')
  const [assignee, setAssignee] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const me = people.data?.me || ''
  const chosen = assignee ?? me

  const save = async () => {
    if (!title.trim()) { setErr(t('task_title_required')); return }
    setBusy(true)
    setErr(null)
    const at = due === 'none' ? null : presetTime(due).toISOString()
    try {
      await api('/api/crm/tasks', {
        method: 'POST',
        body: {
          title: title.trim(), description: details.trim() || null, due_at: at, remind_at: at, priority,
          assignee_id: chosen || null, contact_id: params.contact_id || null, conversation_id: params.conversation_id || null,
        },
      })
      toast(t('task_created'))
      router.back()
    } catch (e) {
      setErr(errText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Screen>
      <TopBar title={t('task_new')} subtitle={params.contact_name ? `${t('task_customer')}: ${params.contact_name}` : undefined} />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={{ padding: 18, gap: 18, paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
          <Field label={t('task_title_label')} placeholder={t('task_title_ph')} value={title} onChangeText={setTitle} maxLength={200} error={err && !title.trim() ? err : null} autoFocus />
          <Field label={t('task_details')} value={details} onChangeText={setDetails} maxLength={4000} multiline />
          <Pills<Due> label={t('task_due')} value={due} onChange={setDue} items={[
            { key: 'in_1h', label: t('due_1h') }, ...(eveningAhead() || due === 'today_eve' ? [{ key: 'today_eve' as const, label: t('due_today_eve') }] : []), { key: 'tomorrow', label: t('due_tomorrow') },
            { key: 'in_3_days', label: t('due_3_days') }, { key: 'next_week', label: t('due_next_week') }, { key: 'none', label: t('due_none') },
          ]} />
          <Pills<string> label={t('task_priority')} value={priority} onChange={setPriority} items={PRIORITIES.map(p => ({ key: p, label: t(`prio_${p}` as Key) }))} />
          {(people.data?.people.length || 0) > 1 ? (
            <Pills<string> label={t('task_assignee')} value={chosen} onChange={setAssignee}
              items={(people.data?.people || []).map(p => ({ key: p.id, label: p.id === me ? t('you') : p.name }))} />
          ) : null}
          {err && title.trim() ? <T color={C.danger} size={13}>{err}</T> : null}
          <Btn title={t('task_create')} icon="check" loading={busy} onPress={save} />
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  )
}
