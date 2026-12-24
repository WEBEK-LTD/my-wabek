import React, { useEffect, useState } from 'react'
import { ActivityIndicator, FlatList, Pressable, RefreshControl, View } from 'react-native'
import { router } from 'expo-router'
import { useI18n } from '@/i18n'
import { useGT, type GrowthKey } from '@/i18n/growth'
import { api } from '@/lib/api'
import { usePaged } from '@/lib/paged'
import { useApi } from '@/lib/useApi'
import { C } from '@/lib/theme'
import type { LoyaltyMember, LoyaltyReward, LoyaltyTx } from '@/lib/growth/types'
import { Avatar, Empty, Loader, Ltr, Screen, Segmented, T, Toggle, TopBar, useToast } from '@/components/ui'
import { GateView, SearchBox, useDebounced, useRunner } from '@/components/CrmKit'
import { Fab, Guard, Tiles, useCanEdit } from '@/components/GrowthKit'
import { AdjustSheet, RewardSheet } from '@/components/LoyaltySheets'
import { usePhone } from '@/lib/usePhone'

type Tab = 'members' | 'rewards' | 'activity'
interface Overview { stats: { members: number; outstanding: number; issued_30d: number; redeemed_30d: number; active_coupons: number }; recent: LoyaltyTx[] }

export default function Loyalty() {
  const gt = useGT()
  return (
    <Screen>
      <TopBar title={gt('gr_loyalty')} subtitle={gt('gr_loyalty_sub')} />
      <Guard feature="allow_loyalty" perm="growth" area={gt('gr_loyalty')}><Body /></Guard>
    </Screen>
  )
}

function Body() {
  const { fmtNumber } = useI18n()
  const gt = useGT()
  const canEdit = useCanEdit('growth')
  const [tab, setTab] = useState<Tab>('members')
  const [adjusting, setAdjusting] = useState(false)
  const [changed, setChanged] = useState(0)
  const [newReward, setNewReward] = useState(false)
  const ov = useApi<Overview>('/api/growth/loyalty/overview')
  const s = ov.data?.stats

  if (ov.error && !ov.data) return <GateView error={ov.error} area={gt('gr_loyalty')} onRetry={ov.reload} />
  const header = (
    <View style={{ gap: 12, paddingBottom: 10 }}>
      {s ? (
        <Tiles items={[
          { label: gt('gr_l_members'), value: fmtNumber(s.members) },
          { label: gt('gr_l_outstanding'), value: fmtNumber(s.outstanding), tone: 'brand' },
          { label: gt('gr_l_redeemed_30d'), value: fmtNumber(s.redeemed_30d), tone: 'success' },
        ]} />
      ) : ov.loading ? <Loader /> : null}
      <View style={{ paddingHorizontal: 16 }}>
        <Segmented<Tab> value={tab} onChange={setTab} items={[{ key: 'members', label: gt('gr_l_tab_members') }, { key: 'rewards', label: gt('gr_l_tab_rewards') }, { key: 'activity', label: gt('gr_l_tab_activity') }]} />
      </View>
    </View>
  )
  return (
    <View style={{ flex: 1 }}>
      {tab === 'members' ? <Members header={header} onRefreshAll={ov.silentReload} changed={changed} />
        : tab === 'rewards' ? <Rewards header={header} canEdit={canEdit} openNew={newReward} closeNew={() => setNewReward(false)} />
          : <Activity header={header} rows={ov.data?.recent || []} refreshing={ov.refreshing} onRefresh={ov.refresh} />}
      {canEdit && tab === 'members' ? <Fab label={gt('gr_l_adjust')} onPress={() => setAdjusting(true)} /> : null}
      {canEdit && tab === 'rewards' ? <Fab label={gt('gr_l_new_reward')} onPress={() => setNewReward(true)} /> : null}
      <AdjustSheet visible={adjusting} onClose={() => setAdjusting(false)} onDone={() => { void ov.silentReload(); setChanged(n => n + 1) }} />
    </View>
  )
}

function Members({ header, onRefreshAll, changed }: { header: React.ReactElement; onRefreshAll: () => void; changed: number }) {
  const { t, fmtNumber, fmtRelative } = useI18n()
  const { who } = usePhone()
  const gt = useGT()
  const [search, setSearch] = useState('')
  const q = useDebounced(search.trim())
  const list = usePaged<{ members: LoyaltyMember[]; total?: number }, LoyaltyMember>('/api/growth/loyalty/members', { q }, { pick: r => r.members, style: 'page1', size: 50 })
  const { silentReload } = list
  // Points were added or taken: the balances in the list are old.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (changed) void silentReload() }, [changed])
  return (
    <FlatList
      data={list.items}
      keyExtractor={m => m.id}
      contentContainerStyle={{ paddingBottom: 110, flexGrow: 1 }}
      refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={() => { void list.refresh(); onRefreshAll() }} tintColor={C.teal} />}
      ListHeaderComponent={<View style={{ gap: 12, paddingBottom: 10 }}>{header}<View style={{ paddingHorizontal: 16 }}><SearchBox value={search} onChange={setSearch} placeholder={gt('gr_l_search')} /></View>{list.loading && !list.data ? <Loader /> : null}</View>}
      onEndReachedThreshold={0.4}
      onEndReached={() => void list.loadMore()}
      ListFooterComponent={list.loadingMore ? <ActivityIndicator color={C.teal} style={{ marginTop: 12 }} /> : undefined}
      renderItem={({ item, index }) => (
        <Pressable accessibilityRole="button" accessibilityLabel={who(item.name, item.phone)} onPress={() => router.push(`/loyalty/${item.id}`)}
          style={({ pressed }) => [{ marginHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64, paddingHorizontal: 12, backgroundColor: C.surface, borderWidth: 1, borderColor: C.line, borderTopWidth: index === 0 ? 1 : 0, borderTopLeftRadius: index === 0 ? 18 : 0, borderTopRightRadius: index === 0 ? 18 : 0 }, pressed && { backgroundColor: C.surface2 }]}>
          <Avatar name={who(item.name, item.phone)} size={38} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <T w="medium" size={14.5} numberOfLines={1}>{who(item.name, item.phone)}</T>
            <T size={12} color={C.muted} numberOfLines={1}>{item.last_order_at ? gt('gr_l_last_order', { when: fmtRelative(item.last_order_at) }) : gt('gr_l_orders', { n: item.orders_count })}</T>
          </View>
          <View style={{ alignItems: 'flex-end' }}>
            <Ltr w="bold" size={16} color={C.brandInk}>{fmtNumber(item.points_balance)}</Ltr>
            <T size={11} color={C.muted}>{gt('gr_l_points')}</T>
          </View>
        </Pressable>
      )}
      ListEmptyComponent={list.loading && !list.data ? undefined : list.error ? <GateView error={list.error} area={gt('gr_loyalty')} onRetry={list.reload} /> : <Empty icon="trophy" title={q ? t('cx_no_results') : gt('gr_l_empty')} subtitle={q ? undefined : gt('gr_l_empty_sub')} />}
    />
  )
}

function Rewards({ header, canEdit, openNew, closeNew }: { header: React.ReactElement; canEdit: boolean; openNew: boolean; closeNew: () => void }) {
  const { fmtNumber } = useI18n()
  const gt = useGT()
  const toast = useToast()
  const { busy, run } = useRunner(toast)
  const list = useApi<{ rewards: LoyaltyReward[] }>('/api/growth/loyalty/rewards')
  const toggle = (r: LoyaltyReward, on: boolean) =>
    run(r.id, () => api(`/api/growth/loyalty/rewards/${r.id}`, { method: 'PUT', body: { ...r, is_active: on } }), on ? gt('gr_l_reward_on') : gt('gr_l_reward_off'), list.silentReload)
  return (
    <>
      <FlatList
        data={list.data?.rewards || []}
        keyExtractor={r => r.id}
        contentContainerStyle={{ paddingBottom: 110, flexGrow: 1 }}
        refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={list.refresh} tintColor={C.teal} />}
        ListHeaderComponent={<View style={{ paddingBottom: 10 }}>{header}{list.loading && !list.data ? <Loader /> : null}</View>}
        ItemSeparatorComponent={() => <View style={{ height: 10 }} />}
        renderItem={({ item }) => (
          <View style={{ marginHorizontal: 16, padding: 14, borderRadius: 18, backgroundColor: C.surface, borderWidth: 1, borderColor: C.line, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <T w="semibold" size={14.5} numberOfLines={1}>{item.name}</T>
              <T size={12.5} color={C.muted}>{gt('gr_l_reward_line', { points: fmtNumber(item.points_cost), value: item.discount_type === 'percent' ? `${fmtNumber(item.discount_value)}%` : fmtNumber(item.discount_value), days: item.valid_days })}</T>
            </View>
            <Toggle value={item.is_active} label={item.name} disabled={!canEdit || busy === item.id} onChange={v => void toggle(item, v)} />
          </View>
        )}
        ListEmptyComponent={list.loading && !list.data ? undefined : list.error ? <GateView error={list.error} area={gt('gr_loyalty')} onRetry={list.reload} /> : <Empty icon="trophy" title={gt('gr_l_no_rewards')} subtitle={gt('gr_l_no_rewards_sub')} />}
      />
      <RewardSheet visible={openNew} onClose={closeNew} onDone={list.silentReload} />
    </>
  )
}

function Activity({ header, rows, refreshing, onRefresh }: { header: React.ReactElement; rows: LoyaltyTx[]; refreshing: boolean; onRefresh: () => void }) {
  const { fmtNumber, fmtRelative } = useI18n()
  const gt = useGT()
  const { who } = usePhone()
  return (
    <FlatList
      data={rows}
      keyExtractor={r => r.id}
      contentContainerStyle={{ paddingBottom: 40, flexGrow: 1 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={C.teal} />}
      ListHeaderComponent={<View style={{ paddingBottom: 10 }}>{header}</View>}
      renderItem={({ item }) => (
        <View style={{ marginHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 11, borderBottomWidth: 1, borderBottomColor: C.lineSoft }}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <T size={14} numberOfLines={1}>{who(item.account?.name, item.account?.phone)}</T>
            <T size={12} color={C.muted} numberOfLines={1}>{[gt(`gr_lk_${item.kind}` as GrowthKey), item.note, fmtRelative(item.created_at)].filter(Boolean).join(' · ')}</T>
          </View>
          <Ltr w="bold" size={15} color={item.points >= 0 ? C.success : C.danger}>{`${item.points >= 0 ? '+' : ''}${fmtNumber(item.points)}`}</Ltr>
        </View>
      )}
      ListEmptyComponent={<Empty icon="clock" title={gt('gr_l_no_activity')} />}
    />
  )
}
