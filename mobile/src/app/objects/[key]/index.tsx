// Records of one custom object type (GET /api/crm/objects/:key/records?search&page&limit).
import React, { useState } from 'react'
import { ActivityIndicator, FlatList, Pressable, RefreshControl, View } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import { useI18n } from '@/i18n'
import { usePaged } from '@/lib/paged'
import { useFeatures } from '@/lib/features'
import { C } from '@/lib/theme'
import { displayValue, type ObjField } from '@/lib/sales/logic'
import { useSalesT } from '@/i18n/sales'
import { Empty, IconBtn, Loader, Screen, T, TopBar } from '@/components/ui'
import { GateView, SearchBox, useDebounced } from '@/components/CrmKit'
import { Icon } from '@/components/Icon'

interface Rec { id: string; title: string; values: Record<string, string>; updated_at: string; contact: { name: string | null; phone: string } | null; company: { name: string } | null }
interface Type { key: string; label: string; label_plural: string | null; fields: ObjField[]; primary_field: string | null }

export default function ObjectRecords() {
  const { key } = useLocalSearchParams<{ key: string }>()
  const { fmtNumber, fmtRelative } = useI18n()
  const st = useSalesT()
  const { can } = useFeatures()
  const [q, setQ] = useState('')
  const search = useDebounced(q)
  const list = usePaged<{ type: Type; records: Rec[]; total: number }, Rec>(key ? `/api/crm/objects/${key}/records` : null, { search: search || undefined },
    { pick: r => r.records, style: 'page1', size: 50 })
  const type = list.data?.type
  const extra = (type?.fields || []).filter(f => f.key !== type?.primary_field).slice(0, 2)
  const canEdit = can({ feature: 'allow_custom_objects', perm: 'b2b', need: 'edit' })

  return (
    <Screen>
      <TopBar title={type ? type.label_plural || type.label : st('ob_title')} subtitle={list.data ? st('ob_n_records', { n: fmtNumber(list.total) }) : undefined}
        right={type && canEdit ? <IconBtn name="plus" label={st('ob_new')} tone="teal" size={40} onPress={() => router.push({ pathname: '/objects/[key]/edit', params: { key: key! } })} /> : undefined} />
      <View style={{ paddingHorizontal: 16, paddingBottom: 8 }}><SearchBox value={q} onChange={setQ} placeholder={st('ob_search')} /></View>
      {list.loading && !list.data ? <Loader /> : list.error && !list.data ? <GateView error={list.error} area={st('ob_title')} onRetry={list.reload} /> : (
        <FlatList data={list.items} keyExtractor={x => x.id} contentContainerStyle={{ paddingBottom: 48, flexGrow: 1 }}
          refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={list.refresh} tintColor={C.teal} />}
          onEndReached={() => void list.loadMore()} onEndReachedThreshold={0.4}
          ListFooterComponent={list.loadingMore ? <ActivityIndicator color={C.teal} /> : undefined}
          ListEmptyComponent={<Empty icon="doc" title={search ? st('no_results') : st('ob_no_records')} action={canEdit && !search ? { label: st('ob_new'), onPress: () => router.push({ pathname: '/objects/[key]/edit', params: { key: key! } }) } : undefined} />}
          renderItem={({ item: x }) => (
            <Pressable accessibilityRole="button" accessibilityLabel={x.title} onPress={() => router.push({ pathname: '/objects/[key]/[id]', params: { key: key!, id: x.id } })}
              style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 12, minHeight: 60, borderBottomWidth: 1, borderBottomColor: C.lineSoft, backgroundColor: C.surface }, pressed && { backgroundColor: C.surface2 }]}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <T w="semibold" size={14.5} numberOfLines={1}>{x.title || '—'}</T>
                <T size={12} color={C.muted} numberOfLines={1}>{[...extra.map(f => displayValue(f, x.values?.[f.key])), x.contact?.name || x.company?.name || '', fmtRelative(x.updated_at)].filter(Boolean).join(' · ')}</T>
              </View>
              <Icon name="chevron" size={14} color="#9BB0B2" stroke={2.2} />
            </Pressable>
          )} />
      )}
    </Screen>
  )
}
