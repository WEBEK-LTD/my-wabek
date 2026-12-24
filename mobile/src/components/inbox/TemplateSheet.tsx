import React, { useEffect, useState } from 'react'
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useI18n } from '@/i18n'
import { useInboxT } from '@/i18n/inbox'
import { api } from '@/lib/api'
import { useErrorText } from '@/lib/useApi'
import { pickDocument, pickMedia, uploadFile } from '@/lib/inbox/files'
import { templateRequest, tplFile, tplLink, tplVars, TPL_HEADER } from '@/lib/inbox/logic'
import { C } from '@/lib/theme'
import type { Template } from '@/lib/types'
import { Modal } from '@/components/AppModal'
import { Btn, Field, Loader, Ltr, T } from '@/components/ui'

/** File types and size Meta takes in the header of a template. */
const TPL_FILES = {
  image: { types: ['image/jpeg', 'image/png'], mb: 5 },
  video: { types: ['video/mp4', 'video/3gpp'], mb: 16 },
  document: { types: ['application/pdf'], mb: 16 },
}

/** Choose an approved template of a Cloud API number, fill it in and send it. */
export function TemplateSheet({ instanceId, onClose, onSend }: { instanceId: string; onClose: () => void; onSend: (template: ReturnType<typeof templateRequest>) => Promise<void> }) {
  const { t } = useI18n()
  const ti = useInboxT()
  const errText = useErrorText()
  const [list, setList] = useState<Template[] | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [pick, setPick] = useState<Template | null>(null)
  const [values, setValues] = useState<Record<string, string>>({})
  const [media, setMedia] = useState<{ url: string; filename: string; mime_type: string } | null>(null)
  const [uploading, setUploading] = useState(false)
  const [fileError, setFileError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    api<{ templates: Template[] }>('/api/whatsapp/templates', { query: { instance_id: instanceId } })
      .then(r => setList((r.templates || []).filter(x => x.status === 'APPROVED')))
      .catch(e => setError(e))
  }, [instanceId])

  const open = (tpl: Template | null) => { setPick(tpl); setValues({}); setMedia(null); setFileError('') }
  const file = pick ? tplFile(pick) : undefined
  const fields: { key: string; label: string; max: number; url?: string }[] = pick ? [
    ...(pick.headerVariableCount ? [{ key: TPL_HEADER, label: ti('ib_tpl_header_var'), max: 60 }] : []),
    ...tplVars(pick).map(k => ({ key: k, label: pick.parameterFormat === 'NAMED' ? k : t('template_value', { n: k }), max: 1024 })),
    ...(pick.urlButtons || []).map(b => ({ key: tplLink(b.index), label: ti('ib_tpl_link', { label: b.text }), max: 2000, url: b.url })),
  ] : []

  const chooseFile = async (kind: keyof typeof TPL_FILES) => {
    setUploading(true)
    setFileError('')
    try {
      const f = kind === 'document' ? await pickDocument('application/pdf') : await pickMedia([kind === 'image' ? 'images' : 'videos'])
      if (!f) return
      const { types, mb } = TPL_FILES[kind]
      if (!types.includes(f.mime)) return setFileError(ti('ib_tpl_file_type'))
      if ((f.size || 0) > mb * 1024 * 1024) return setFileError(ti('ib_tpl_file_size', { n: mb }))
      const up = await uploadFile(f)
      setMedia({ url: up.url, filename: up.filename, mime_type: up.mimeType })
    } catch (e) {
      setFileError(errText(e))
    } finally {
      setUploading(false)
    }
  }

  return (
    <Modal transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <Pressable accessibilityLabel={t('close')} onPress={onClose} style={{ flex: 1, backgroundColor: 'rgba(2,26,29,0.55)' }} />
        <SafeAreaView edges={['bottom']} style={{ maxHeight: '80%', backgroundColor: C.surface, borderTopLeftRadius: 30, borderTopRightRadius: 30, padding: 20, gap: 12 }}>
          <View style={{ alignSelf: 'center', width: 44, height: 5, borderRadius: 3, backgroundColor: C.line }} />
          <T w="bold" size={18} accessibilityRole="header">{pick ? pick.name : t('choose_template')}</T>
          <ScrollView contentContainerStyle={{ gap: 10 }} keyboardShouldPersistTaps="handled">
            {error ? <T color={C.danger}>{errText(error)}</T> : list === null ? <Loader /> : pick ? (
              <>
                <View style={{ padding: 12, borderRadius: 14, backgroundColor: C.bg, gap: 4 }}>
                  {pick.headerText ? <T w="semibold" size={13.5}>{pick.headerText}</T> : null}
                  <T size={13.5}>{pick.body}</T>
                </View>
                {file ? (
                  <>
                    <Btn title={media ? ti('ib_tpl_file_change') : ti(`ib_tpl_file_${file}`)} variant="outline" size="md" icon="attach" loading={uploading} onPress={() => void chooseFile(file)} />
                    {media ? <Ltr size={12.5} color={C.muted} numberOfLines={1}>{media.filename}</Ltr> : null}
                    {fileError ? <T size={12.5} color={C.danger}>{fileError}</T> : null}
                  </>
                ) : null}
                {fields.map(f => (
                  <Field
                    key={f.key}
                    label={f.label}
                    hint={f.url?.replace(/\{\{\s*1\s*\}\}/, m => values[f.key]?.trim() || m)}
                    ltr={!!f.url}
                    autoCapitalize={f.url ? 'none' : undefined}
                    autoCorrect={!f.url}
                    maxLength={f.max}
                    value={values[f.key] || ''}
                    onChangeText={v => setValues(vs => ({ ...vs, [f.key]: v }))}
                  />
                ))}
                <Btn
                  title={t('send')}
                  variant="teal"
                  loading={busy}
                  disabled={fields.some(f => !values[f.key]?.trim()) || (!!file && !media) || uploading}
                  onPress={async () => {
                    setBusy(true)
                    await onSend(templateRequest(pick, values, media))
                    setBusy(false)
                  }}
                />
                <Btn title={t('back')} variant="ghost" size="md" disabled={uploading} onPress={() => open(null)} />
              </>
            ) : list.length === 0 ? (
              <T color={C.muted}>{t('no_templates')}</T>
            ) : (
              list.map(tpl => (
                <Pressable
                  key={`${tpl.name}-${tpl.language}`}
                  accessibilityRole="button"
                  accessibilityState={{ disabled: !!tpl.blocked }}
                  disabled={!!tpl.blocked}
                  onPress={() => open(tpl)}
                  style={{ padding: 14, borderRadius: 16, borderWidth: 1, borderColor: C.line, gap: 4, backgroundColor: tpl.blocked ? C.bg : undefined }}
                >
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
                    <Ltr w="semibold" size={14}>{tpl.name}</Ltr>
                    <Ltr size={12} color={C.muted}>{tpl.language}</Ltr>
                  </View>
                  <T size={12.5} color={C.muted} numberOfLines={2}>{tpl.body}</T>
                  {tpl.blocked ? <T size={12} color={C.warning}>{ti(`ib_tpl_no_${tpl.blocked}`)}</T> : null}
                </Pressable>
              ))
            )}
          </ScrollView>
        </SafeAreaView>
      </KeyboardAvoidingView>
    </Modal>
  )
}
