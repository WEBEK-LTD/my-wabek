// Courier mode: my route for today (team members who are couriers).
import React from 'react'
import { FlatList, Pressable, RefreshControl, View } from 'react-native'
import { router } from 'expo-router'
import { useI18n, type Key } from '@/i18n'
import { useApi } from '@/lib/useApi'
import { useMoney } from '@/lib/money'
import { C } from '@/lib/theme'
import { STOP_TONE, isOpen, progress, sortStops, type CourierRoute, type Stop } from '@/lib/courier'
import { Badge, Empty, Loader, Ltr, Screen, T, TopBar } from '@/components/ui'
import { Icon } from '@/components/Icon'
import { GateView, Stat } from '@/components/CrmKit'

export default function CourierRouteScreen() {
  const { t, fmtNumber, fmtDate } = useI18n()
  const money = useMoney()
  const q = useApi<CourierRoute>('/api/delivery/me', { pollMs: 60000 })
  const d = q.data
  const p = d ? progress(d.jobs) : null
  // One pair of amounts per currency (servers before this release only name the first).
  const cash = d?.cash.currencies ?? (d && d.cash.due > 0 ? [d.cash] : [])

  return (
    <Screen>
      <TopBar title={t('courier_title')} subtitle={d ? fmtDate(d.date + 'T12:00:00Z', { weekday: 'long', day: 'numeric', month: 'long' }) : undefined} />
      {q.error && !d ? (
        <GateView error={q.error} area={t('hub_courier')} onRetry={q.reload} notFound="courier_not_courier" />
      ) : !d ? <Loader /> : (
        <FlatList
          data={sortStops(d.jobs)}
          keyExtractor={j => j.id}
          contentContainerStyle={{ paddingBottom: 48, flexGrow: 1 }}
          refreshControl={<RefreshControl refreshing={q.refreshing} onRefresh={q.refresh} tintColor={C.teal} />}
          ItemSeparatorComponent={() => <View style={{ height: 10 }} />}
          ListHeaderComponent={p && p.total > 0 ? (
            <View style={{ gap: 12, paddingHorizontal: 16, paddingBottom: 14 }}>
              <View style={{ padding: 16, borderRadius: 22, backgroundColor: C.deep, gap: 10 }}>
                <T w="semibold" color={C.onDeep}>{t('courier_progress', { done: fmtNumber(p.done), total: fmtNumber(p.total) })}</T>
                <View style={{ height: 8, borderRadius: 4, backgroundColor: C.glass, overflow: 'hidden' }}>
                  <View style={{ width: `${Math.round(p.pct * 100)}%`, height: 8, borderRadius: 4, backgroundColor: C.teal }} />
                </View>
                {d.store ? <T size={12.5} color={C.onDeepMuted}>{d.store}</T> : null}
              </View>
              {cash.map(c => (
                <View key={c.currency} style={{ flexDirection: 'row', gap: 8 }}>
                  <Stat value={money(c.collected, c.currency)} label={t('courier_cash_collected')} tone="success" />
                  <Stat value={money(c.due, c.currency)} label={t('courier_cash_due')} />
                </View>
              ))}
            </View>
          ) : undefined}
          ListEmptyComponent={<Empty icon="truck" title={t('courier_empty')} subtitle={t('courier_empty_sub')} />}
          ListFooterComponent={p && p.total > 0 && p.done === p.total ? <Empty icon="checkCircle" title={t('courier_done')} subtitle={t('courier_done_sub')} /> : undefined}
          renderItem={({ item, index }) => <StopRow stop={item} n={index + 1} />}
        />
      )}
    </Screen>
  )
}

function StopRow({ stop: s, n }: { stop: Stop; n: number }) {
  const { t, fmtNumber, fmtTime } = useI18n()
  const money = useMoney()
  const open = isOpen(s.status)
  return (
    <Pressable onPress={() => router.push(`/courier/${s.id}`)} accessibilityRole="button"
      style={({ pressed }) => ({ marginHorizontal: 16, padding: 14, borderRadius: 22, backgroundColor: C.surface, borderWidth: 1, borderColor: C.line, opacity: pressed ? 0.85 : open ? 1 : 0.7, flexDirection: 'row', gap: 12 })}>
      <View style={{ width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', backgroundColor: s.status === 'delivered' ? C.successBg : s.status === 'failed' ? C.dangerBg : C.chip }}>
        {s.status === 'delivered' ? <Icon name="check" size={17} color={C.success} /> : s.status === 'failed' ? <Icon name="close" size={17} color={C.danger} /> : <T w="bold" size={14} color={C.chipInk}>{fmtNumber(n)}</T>}
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <T w="semibold" size={15} numberOfLines={1} style={{ flexShrink: 1 }}>{s.customer_name || t('courier_customer')}</T>
          {s.order_ref ? <Ltr size={12} color={C.muted}>{`#${s.order_ref}`}</Ltr> : null}
        </View>
        <T size={13} color={C.muted} numberOfLines={2}>{[s.address_text, s.city].filter(Boolean).join(', ') || t('courier_no_address')}</T>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 4, alignItems: 'center' }}>
          <Badge label={t(`courier_st_${s.status}` as Key)} tone={STOP_TONE[s.status]} dot />
          {s.cod_amount > 0 ? (s.cash_collected !== null && !open
            ? <Badge label={t('courier_collected', { amount: money(s.cash_collected, s.currency) })} tone="success" />
            : <Badge label={t('courier_collect', { amount: money(s.cod_amount, s.currency) })} tone="warning" />) : null}
          {s.carried ? <Badge label={t('courier_earlier')} tone="neutral" /> : null}
          {s.status === 'on_the_way' && s.eta_at ? <T size={12} color={C.brandInk}>{t('courier_eta', { time: fmtTime(s.eta_at) })}</T> : null}
        </View>
      </View>
      <Icon name="chevron" size={18} color={C.faint} />
    </Pressable>
  )
}
