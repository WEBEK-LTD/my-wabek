// Create or edit a custom object record from its schema.
// POST /api/crm/objects/:key/records {values} · PATCH /api/crm/objects/:key/records/:id {values} (b2b edit, allow_custom_objects).
import React, { useEffect, useState } from 'react'
import { Pressable, View } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import { api, ApiError } from '@/lib/api'
import { useApi, useErrorText } from '@/lib/useApi'
import { C } from '@/lib/theme'
import { toForm, toRecordValues, type ObjField } from '@/lib/sales/logic'
import { useSalesT } from '@/i18n/sales'
import { Btn, Field, T, useToast } from '@/components/ui'
import { ActionBar } from '@/components/CrmKit'
import { AreaScreen } from '@/components/SalesKit'

export default function EditRecord() {
  const { key, id } = useLocalSearchParams<{ key: string; id?: string }>()
  const st = useSalesT()
  const toast = useToast()
  const errText = useErrorText()
  const t = useApi<{ type: { label: string; fields: ObjField[] } }>(key && !id ? `/api/crm/objects/${key}` : null)
  const rec = useApi<{ type: { label: string; fields: ObjField[] }; record: { values: Record<string, string> } }>(key && id ? `/api/crm/objects/${key}/records/${id}` : null)
  const type = id ? rec.data?.type : t.data?.type
  const src = id ? rec : t
  const [form, setForm] = useState<Record<string, string> | null>(null)
  const [bad, setBad] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)

  useEffect(() => { if (type && !form) setForm(toForm(type.fields, id ? rec.data?.record.values : null)) }, [type, form, id, rec.data])

  const save = async () => {
    if (!type || !form) return
    const { values, invalid } = toRecordValues(type.fields, form)
    if (invalid.length) { setBad(Object.fromEntries(invalid.map(k => [k, st('ob_invalid')]))); return }
    setBad({})
    setSaving(true)
    try {
      if (id) await api(`/api/crm/objects/${key}/records/${id}`, { method: 'PATCH', body: { values } })
      else await api(`/api/crm/objects/${key}/records`, { method: 'POST', body: { values: Object.fromEntries(Object.entries(values).filter(([, v]) => v !== null)) } })
      toast(st('ob_saved'))
      router.back()
    } catch (e) {
      const errs = e instanceof ApiError && Array.isArray(e.data.errors) ? (e.data.errors as { field: string }[]) : []
      if (errs.length) setBad(Object.fromEntries(errs.map(x => [x.field, st('ob_invalid')])))
      else toast(errText(e), 'error')
    } finally { setSaving(false) }
  }

  return (
    <AreaScreen title={id ? st('ob_edit') : st('ob_new')} subtitle={type?.label} area={st('ob_title')} loading={src.loading && !src.data} error={!src.data ? src.error : null}
      onRetry={src.reload}
      footer={type && form ? <ActionBar><Btn title={st('save')} variant="teal" size="md" style={{ flex: 1 }} loading={saving} onPress={() => void save()} /></ActionBar> : null}>
      {type && form ? type.fields.map(f => (
        f.type === 'select' && f.options?.length ? (
          <View key={f.key} style={{ gap: 6 }}>
            <T w="semibold" size={13}>{f.required ? `${f.label} *` : f.label}</T>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {['', ...f.options].map(o => {
                const on = (form[f.key] || '') === o
                return (
                  <Pressable key={o || '_none'} accessibilityRole="radio" accessibilityState={{ selected: on }} accessibilityLabel={o || st('ob_none')}
                    onPress={() => setForm(x => ({ ...x!, [f.key]: o }))}
                    style={{ minHeight: 40, justifyContent: 'center', paddingHorizontal: 14, borderRadius: 12, backgroundColor: on ? C.deep : C.surface, borderWidth: on ? 0 : 1, borderColor: C.line }}>
                    <T w={on ? 'semibold' : 'medium'} size={13} color={on ? C.onDeep : C.muted}>{o || st('ob_none')}</T>
                  </Pressable>
                )
              })}
            </View>
            {bad[f.key] ? <T size={12.5} color={C.danger}>{bad[f.key]}</T> : null}
          </View>
        ) : (
          <Field key={f.key} label={f.required ? `${f.label} *` : f.label} value={form[f.key] || ''} onChangeText={v => setForm(x => ({ ...x!, [f.key]: v }))}
            error={bad[f.key] || null} ltr={f.type !== 'text'}
            keyboardType={f.type === 'number' || f.type === 'currency' ? 'decimal-pad' : f.type === 'file' ? 'url' : 'default'}
            placeholder={f.type === 'date' ? 'YYYY-MM-DD' : f.type === 'file' ? 'https://' : f.type === 'currency' && f.currency ? f.currency : undefined}
            autoCapitalize={f.type === 'text' ? 'sentences' : 'none'} />
        )
      )) : null}
    </AreaScreen>
  )
}
