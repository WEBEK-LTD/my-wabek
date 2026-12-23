import React, { useState } from 'react'
import { FlatList, RefreshControl, View } from 'react-native'
import { useI18n } from '@/i18n'
import { useGT, type GrowthKey } from '@/i18n/growth'
import { useApi } from '@/lib/useApi'
import { useMoney } from '@/lib/money'
import { C } from '@/lib/theme'
import { Avatar, Empty, Loader, Ltr, Screen, Segmented, T, TopBar } from '@/components/ui'
import { GateView } from '@/components/CrmKit'
import { Guard, Tiles, ToneBadge, shareLink } from '@/components/GrowthKit'
import { IconBtn } from '@/components/ui'
import { usePhone } from '@/lib/usePhone'

interface Code { id: string; code: string; name: string | null; phone: string; clicks: number; signups: number; conversions: number; points_earned: number; link: string }
interface Ref { id: string; friend_phone: string; friend_name: string | null; status: string; order_amount: number | null; created_at: string; code: { code: string; name: string | null; phone: string } | null }
interface Answer { stats: { codes: number; clicks: number; signups: number; conversions: number; points: number; revenue: number }; leaderboard: Code[]; referrals: Ref[] }

const TONE: Record<string, 'brand' | 'success' | 'violet' | 'danger'> = { signed_up: 'brand', converted: 'success', rewarded: 'violet', rejected: 'danger' }

export default function Referrals() {
  const gt = useGT()
  return (
    <Screen>
      <TopBar title={gt('gr_referrals')} subtitle={gt('gr_referrals_sub')} />
      <Guard feature="allow_referrals" perm="growth" area={gt('gr_referrals')}><Body /></Guard>
    </Screen>
  )
}

function Body() {
  const { fmtNumber, fmtRelative } = useI18n()
  const gt = useGT()
  const money = useMoney()
  const { who } = usePhone()
  const [tab, setTab] = useState<'referrals' | 'codes'>('referrals')
  const d = useApi<Answer>('/api/growth/referrals')
  const s = d.data?.stats
  if (d.error && !d.data) return <GateView error={d.error} area={gt('gr_referrals')} onRetry={d.reload} />
  const header = (
    <View style={{ gap: 12, paddingBottom: 10 }}>
      {s ? <Tiles items={[
        { label: gt('gr_r_clicks'), value: fmtNumber(s.clicks) },
        { label: gt('gr_r_signups'), value: fmtNumber(s.signups), tone: 'brand' },
        { label: gt('gr_r_conversions'), value: fmtNumber(s.conversions), tone: 'success' },
      ]} /> : <Loader />}
      {s && s.revenue ? <T size={12.5} color={C.muted} style={{ paddingHorizontal: 18 }}>{gt('gr_r_revenue', { v: money(s.revenue, null) })}</T> : null}
      <View style={{ paddingHorizontal: 16 }}>
        <Segmented value={tab} onChange={setTab} items={[{ key: 'referrals', label: gt('gr_r_tab_referrals') }, { key: 'codes', label: gt('gr_r_tab_codes') }]} />
      </View>
    </View>
  )
  const refresh = <RefreshControl refreshing={d.refreshing} onRefresh={d.refresh} tintColor={C.teal} />
  if (tab === 'codes') return (
    <FlatList data={d.data?.leaderboard || []} keyExtractor={c => c.id} refreshControl={refresh} contentContainerStyle={{ paddingBottom: 40, flexGrow: 1 }} ListHeaderComponent={header}
      renderItem={({ item, index }) => (
        <View style={{ marginHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: C.lineSoft }}>
          <Ltr w="bold" size={14} color={C.muted} style={{ width: 24 }}>{String(index + 1)}</Ltr>
          <View style={{ flex: 1, minWidth: 0 }}>
            <T w="medium" size={14.5} numberOfLines={1}>{who(item.name, item.phone)}</T>
            <T size={12} color={C.muted} numberOfLines={1}>{gt('gr_r_code_line', { clicks: fmtNumber(item.clicks), signups: fmtNumber(item.signups), conv: fmtNumber(item.conversions) })}</T>
          </View>
          <IconBtn name="send" label={gt('gr_share')} size={40} onPress={() => void shareLink(item.link)} />
        </View>
      )}
      ListEmptyComponent={d.loading ? undefined : <Empty icon="users" title={gt('gr_r_no_codes')} subtitle={gt('gr_r_no_codes_sub')} />} />
  )
  return (
    <FlatList data={d.data?.referrals || []} keyExtractor={r => r.id} refreshControl={refresh} contentContainerStyle={{ paddingBottom: 40, flexGrow: 1 }} ListHeaderComponent={header}
      renderItem={({ item }) => (
        <View style={{ marginHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 11, borderBottomWidth: 1, borderBottomColor: C.lineSoft }}>
          <Avatar name={who(item.friend_name, item.friend_phone)} size={38} />
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <T w="medium" size={14.5} numberOfLines={1}>{who(item.friend_name, item.friend_phone)}</T>
            <T size={12} color={C.muted} numberOfLines={1}>{gt('gr_r_by', { name: who(item.code?.name, item.code?.phone), when: fmtRelative(item.created_at) })}</T>
          </View>
          <View style={{ alignItems: 'flex-end', gap: 4 }}>
            <ToneBadge label={gt(`gr_rs_${item.status}` as GrowthKey)} tone={TONE[item.status] || 'neutral'} />
            {item.order_amount ? <Ltr size={12} color={C.muted}>{money(item.order_amount, null)}</Ltr> : null}
          </View>
        </View>
      )}
      ListEmptyComponent={d.loading ? undefined : <Empty icon="users" title={gt('gr_r_empty')} subtitle={gt('gr_r_empty_sub')} />} />
  )
}
