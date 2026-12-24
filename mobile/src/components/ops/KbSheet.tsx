// Knowledge-base search sheet for the ticket screen: find an article, insert its text into the reply.
import React, { useCallback, useRef, useState } from 'react'
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, View } from 'react-native'
import { Modal } from '@/components/AppModal'
import { SafeAreaView } from 'react-native-safe-area-context'
import * as WebBrowser from 'expo-web-browser'
import { useI18n } from '@/i18n'
import { useOpsT } from '@/i18n/ops'
import { useApi } from '@/lib/useApi'
import { useFeatures } from '@/lib/features'
import type { KbHit } from '@/lib/ops/types'
import { C, R, shadow } from '@/lib/theme'
import { Btn, Empty, Loader, T } from '../ui'
import { SearchBox, useDebounced } from '../CrmKit'
import { Icon } from '../Icon'

/** [sheet node, open(initialQuery) → article text or null, visible] — the button is hidden without the plan feature. */
export function useKbSheet(): [React.ReactNode, (q?: string) => Promise<string | null>, boolean] {
  const { can } = useFeatures()
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const resolver = useRef<((v: string | null) => void) | null>(null)
  const start = useCallback((q?: string) => new Promise<string | null>(res => { resolver.current = res; setText(q || ''); setOpen(true) }), [])
  const finish = (v: string | null) => { resolver.current?.(v); resolver.current = null; setOpen(false) }
  const node = <Modal visible={open} transparent animationType="slide" onRequestClose={() => finish(null)}>{open ? <Sheet text={text} setText={setText} finish={finish} /> : null}</Modal>
  return [node, start, can({ feature: 'allow_knowledge_base', perm: 'support' })]
}

function Sheet({ text, setText, finish }: { text: string; setText: (v: string) => void; finish: (v: string | null) => void }) {
  const o = useOpsT()
  const { t, isRTL } = useI18n()
  const q = useDebounced(text.trim())
  const r = useApi<{ available: boolean; suggestions: KbHit[] }>(q.length >= 2 ? '/api/crm/kb/suggest' : null, { query: { q } })
  const list = r.data?.suggestions || []
  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
      <Pressable accessibilityRole="button" accessibilityLabel={t('cancel')} onPress={() => finish(null)} style={{ flex: 1, backgroundColor: 'rgba(2,26,29,0.45)' }} />
      <SafeAreaView edges={['bottom']} style={[{ maxHeight: '80%', backgroundColor: C.surface, borderTopLeftRadius: R.xxl, borderTopRightRadius: R.xxl, paddingTop: 10, direction: isRTL ? 'rtl' : 'ltr' }, shadow.card]}>
        <View style={{ alignSelf: 'center', width: 40, height: 5, borderRadius: 3, backgroundColor: C.lineStrong, marginBottom: 10 }} />
        <View style={{ paddingHorizontal: 16, gap: 10 }}>
          <T w="bold" size={18} accessibilityRole="header">{o('kb_title')}</T>
          <SearchBox value={text} onChange={setText} placeholder={o('kb_search')} />
        </View>
        <ScrollView contentContainerStyle={{ padding: 16, gap: 10 }} keyboardShouldPersistTaps="handled">
          {q.length < 2 ? <T size={13} color={C.muted}>{o('kb_hint')}</T>
            : r.loading ? <Loader />
              : r.data && !r.data.available ? <Empty icon="lock" title={o('kb_off')} />
                : list.length === 0 ? <Empty icon="book" title={o('kb_none')} />
                  : list.map(a => (
                    <View key={a.id} style={{ padding: 12, borderRadius: 16, borderWidth: 1, borderColor: C.line, gap: 6 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                        <Icon name="book" size={16} color={C.chipInk} />
                        <T w="semibold" size={14.5} style={{ flex: 1 }} numberOfLines={2}>{a.title}</T>
                      </View>
                      <T size={13} color={C.muted} numberOfLines={4}>{a.snippet}</T>
                      <View style={{ flexDirection: 'row', gap: 8 }}>
                        <Btn title={o('kb_insert')} size="sm" variant="teal" style={{ flex: 1 }} onPress={() => finish(a.text)} />
                        {a.url ? <Btn title={o('kb_open')} size="sm" variant="outline" style={{ flex: 1 }} onPress={() => void WebBrowser.openBrowserAsync(a.url!)} /> : null}
                      </View>
                    </View>
                  ))}
        </ScrollView>
      </SafeAreaView>
    </KeyboardAvoidingView>
  )
}
