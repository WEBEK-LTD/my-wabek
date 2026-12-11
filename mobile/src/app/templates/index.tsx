// Industry templates: browse the packs (pipelines, fields, replies, automations…) ready for each business type.
import React from 'react'
import { FlatList, Pressable, RefreshControl, View } from 'react-native'
import { router } from 'expo-router'
import { useI18n } from '@/i18n'
import { useOpsT } from '@/i18n/ops'
import { useApi } from '@/lib/useApi'
import type { Pack } from '@/lib/ops/types'
import { C, shadow } from '@/lib/theme'
import { Badge, Empty, Loader, Screen, T, TopBar } from '@/components/ui'
import { GateView } from '@/components/CrmKit'
import { Icon } from '@/components/Icon'

function packLine(p: Pack, o: ReturnType<typeof useOpsT>, n: (x: number) => string): string {
  const c = p.counts
  return [
    c.pipelines ? o('tp_n_pipelines', { n: n(c.pipelines) }) : '',
    c.fields ? o('tp_n_fields', { n: n(c.fields) }) : '',
    c.quick_replies + c.message_templates ? o('tp_n_messages', { n: n(c.quick_replies + c.message_templates) }) : '',
    c.automations ? o('tp_n_automations', { n: n(c.automations) }) : '',
  ].filter(Boolean).join(' · ')
}

export default function Templates() {
  const o = useOpsT()
  const { lang, fmtNumber } = useI18n()
  const q = useApi<{ packs: Pack[]; allowed: boolean; migrated: boolean }>('/api/onboarding/templates', { query: { lang } })
  const list = q.data?.packs || []
  return (
    <Screen>
      <TopBar title={o('tp_title')} subtitle={o('tp_sub')} />
      {q.loading && !q.data ? <Loader /> : !q.data ? <GateView error={q.error} area={o('tp_title')} onRetry={q.reload} /> : (
        <FlatList data={list} keyExtractor={p => p.id}
          refreshControl={<RefreshControl refreshing={q.refreshing} onRefresh={q.refresh} tintColor={C.teal} />}
          contentContainerStyle={{ padding: 16, gap: 10, paddingBottom: 40 }}
          ListHeaderComponent={!q.data.allowed ? (
            <View style={{ padding: 12, borderRadius: 16, backgroundColor: C.warningBg, flexDirection: 'row', gap: 8, alignItems: 'center' }}>
              <Icon name="lock" size={16} color={C.warning} />
              <T size={13} color={C.warning} style={{ flex: 1 }}>{o('tp_locked')}</T>
            </View>
          ) : undefined}
          ListEmptyComponent={<Empty icon="template" title={o('tp_empty')} />}
          renderItem={({ item: p }) => (
            <Pressable accessibilityRole="button" accessibilityLabel={p.name} onPress={() => router.push(`/templates/${p.id}`)}
              style={({ pressed }) => [{ padding: 14, borderRadius: 20, backgroundColor: C.surface, borderWidth: 1, borderColor: C.line, flexDirection: 'row', gap: 12, alignItems: 'center' }, shadow.card, { shadowOpacity: 0.04 }, pressed && { opacity: 0.85 }]}>
              <View style={{ width: 46, height: 46, borderRadius: 15, backgroundColor: p.accent ? `${p.accent}22` : C.chip, alignItems: 'center', justifyContent: 'center' }}>
                <Icon name="template" size={22} color={p.accent || C.chipInk} />
              </View>
              <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <T w="bold" size={15} numberOfLines={1} style={{ flexShrink: 1 }}>{p.name}</T>
                  {p.install?.status === 'installed' ? <Badge label={o('tp_installed')} tone="success" /> : null}
                </View>
                <T size={12.5} color={C.muted} numberOfLines={2}>{p.description}</T>
                <T size={11.5} color={C.faint} numberOfLines={1}>{packLine(p, o, x => fmtNumber(x))}</T>
              </View>
              <Icon name="chevron" size={15} color="#9BB0B2" stroke={2.2} />
            </Pressable>
          )} />
      )}
    </Screen>
  )
}
