import React, { useState } from 'react'
import { FlatList, RefreshControl, View } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import { useI18n } from '@/i18n'
import { useGT, type GrowthKey } from '@/i18n/growth'
import { useApi } from '@/lib/useApi'
import { useMoney } from '@/lib/money'
import { C } from '@/lib/theme'
import type { LoyaltyMember, LoyaltyTx } from '@/lib/growth/types'
import { Avatar, Btn, Empty, Loader, Ltr, Screen, T, TopBar } from '@/components/ui'
import { GateView } from '@/components/CrmKit'
import { Guard, Tiles, useCanEdit } from '@/components/GrowthKit'
import { AdjustSheet } from '@/components/LoyaltySheets'
import { usePhone } from '@/lib/usePhone'

export default function LoyaltyMemberScreen() {
  const gt = useGT()
  return (
    <Screen>
      <Guard feature="allow_loyalty" perm="growth" area={gt('gr_loyalty')}><Body /></Guard>
    </Screen>
  )
}

function Body() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { fmtNumber, fmtDate } = useI18n()
  const gt = useGT()
  const money = useMoney()
  const { phoneText, who } = usePhone()
  const canEdit = useCanEdit('growth')
  const [adjusting, setAdjusting] = useState(false)
  const d = useApi<{ member: LoyaltyMember; transactions: LoyaltyTx[] }>(id ? `/api/growth/loyalty/members/${id}` : null)
  const m = d.data?.member

  if (d.error && !d.data) return <><TopBar title={gt('gr_loyalty')} /><GateView error={d.error} area={gt('gr_loyalty')} onRetry={d.reload} /></>
  if (!m) return <><TopBar title={gt('gr_loyalty')} /><Loader /></>
  return (
    <View style={{ flex: 1 }}>
      <TopBar title={who(m.name, m.phone)} subtitle={m.name ? phoneText(m.phone) : undefined} />
      <FlatList
        data={d.data?.transactions || []}
        keyExtractor={x => x.id}
        contentContainerStyle={{ paddingBottom: 40, flexGrow: 1 }}
        refreshControl={<RefreshControl refreshing={d.refreshing} onRefresh={d.refresh} tintColor={C.teal} />}
        ListHeaderComponent={
          <View style={{ gap: 12, paddingBottom: 6 }}>
            <View style={{ marginHorizontal: 16, padding: 16, borderRadius: 22, backgroundColor: C.deep, flexDirection: 'row', alignItems: 'center', gap: 14 }}>
              <Avatar name={who(m.name, m.phone)} size={48} />
              <View style={{ flex: 1 }}>
                <T size={12.5} color={C.onDeepMuted}>{gt('gr_l_balance')}</T>
                <Ltr w="bold" size={30} color={C.green} style={{ alignSelf: 'flex-start' }}>{fmtNumber(m.points_balance)}</Ltr>
              </View>
            </View>
            <Tiles items={[
              { label: gt('gr_l_lifetime'), value: fmtNumber(m.lifetime_points) },
              { label: gt('gr_l_spent'), value: money(m.total_spent, null, { compact: true }) },
              { label: gt('gr_l_orders_n'), value: fmtNumber(m.orders_count) },
            ]} />
            <View style={{ flexDirection: 'row', gap: 10, paddingHorizontal: 16 }}>
              {canEdit ? <Btn title={gt('gr_l_adjust')} icon="plus" variant="teal" size="md" style={{ flex: 1 }} onPress={() => setAdjusting(true)} /> : null}
              {m.contact_id ? <Btn title={gt('gr_open_contact')} variant="outline" size="md" style={{ flex: 1 }} onPress={() => router.push(`/contact/${m.contact_id}`)} /> : null}
            </View>
            <T w="semibold" size={13} color={C.muted} style={{ paddingHorizontal: 22, marginTop: 6 }} accessibilityRole="header">{gt('gr_l_history')}</T>
          </View>
        }
        renderItem={({ item }) => (
          <View style={{ marginHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 11, borderBottomWidth: 1, borderBottomColor: C.lineSoft }}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <T size={14}>{gt(`gr_lk_${item.kind}` as GrowthKey)}</T>
              <T size={12} color={C.muted} numberOfLines={2}>{[item.note, item.order_ref?.replace(/^\w+:/, '#'), fmtDate(item.created_at)].filter(Boolean).join(' · ')}</T>
            </View>
            <Ltr w="bold" size={15} color={item.points >= 0 ? C.success : C.danger}>{`${item.points >= 0 ? '+' : ''}${fmtNumber(item.points)}`}</Ltr>
          </View>
        )}
        ListEmptyComponent={<Empty icon="clock" title={gt('gr_l_no_activity')} />}
      />
      <AdjustSheet visible={adjusting} onClose={() => setAdjusting(false)} onDone={d.silentReload} phone={m.phone} name={m.name} />
    </View>
  )
}
