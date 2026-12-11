// Companies (B2B): GET /api/crm/companies?search&page&limit (b2b section, allow_companies).
import React, { useState } from 'react'
import { ActivityIndicator, FlatList, Pressable, RefreshControl, View } from 'react-native'
import { router } from 'expo-router'
import { useI18n } from '@/i18n'
import { usePaged } from '@/lib/paged'
import { C } from '@/lib/theme'
import { useSalesT } from '@/i18n/sales'
import { Avatar, Empty, Loader, Screen, T, TopBar } from '@/components/ui'
import { GateView, SearchBox, useDebounced } from '@/components/CrmKit'
import { Icon } from '@/components/Icon'

interface Company { id: string; name: string; domain: string | null; industry: string | null; size: string | null; contacts_count: number; deals_count: number }

export default function Companies() {
  const { fmtNumber } = useI18n()
  const st = useSalesT()
  const [q, setQ] = useState('')
  const search = useDebounced(q)
  const list = usePaged<{ companies: Company[]; total: number }, Company>('/api/crm/companies', { search: search || undefined, sort: 'updated' },
    { pick: r => r.companies, style: 'page1', size: 50 })

  return (
    <Screen>
      <TopBar title={st('co_title')} subtitle={list.data ? st('co_n', { n: fmtNumber(list.total) }) : undefined} />
      <View style={{ paddingHorizontal: 16, paddingBottom: 8 }}><SearchBox value={q} onChange={setQ} placeholder={st('co_search')} /></View>
      {list.loading && !list.data ? <Loader /> : list.error && !list.data ? <GateView error={list.error} area={st('co_title')} onRetry={list.reload} /> : (
        <FlatList data={list.items} keyExtractor={x => x.id} contentContainerStyle={{ paddingBottom: 48, flexGrow: 1 }}
          refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={list.refresh} tintColor={C.teal} />}
          onEndReached={() => void list.loadMore()} onEndReachedThreshold={0.4}
          ListFooterComponent={list.loadingMore ? <ActivityIndicator color={C.teal} /> : undefined}
          ListEmptyComponent={<Empty icon="building" title={search ? st('no_results') : st('co_empty')} />}
          renderItem={({ item: c }) => (
            <Pressable accessibilityRole="button" accessibilityLabel={c.name} onPress={() => router.push({ pathname: '/companies/[id]', params: { id: c.id } })}
              style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 12, minHeight: 64, borderBottomWidth: 1, borderBottomColor: C.lineSoft, backgroundColor: C.surface }, pressed && { backgroundColor: C.surface2 }]}>
              <Avatar name={c.name} size={42} square />
              <View style={{ flex: 1, minWidth: 0 }}>
                <T w="semibold" size={14.5} numberOfLines={1}>{c.name}</T>
                <T size={12} color={C.muted} numberOfLines={1}>{[c.industry, c.domain, c.size ? st('co_size', { s: c.size }) : ''].filter(Boolean).join(' · ') || ' '}</T>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <T size={12} color={C.muted}>{st('co_people_n', { n: fmtNumber(c.contacts_count) })}</T>
                <T size={12} color={C.muted}>{st('co_deals_n', { n: fmtNumber(c.deals_count) })}</T>
              </View>
              <Icon name="chevron" size={14} color="#9BB0B2" stroke={2.2} />
            </Pressable>
          )} />
      )}
    </Screen>
  )
}
