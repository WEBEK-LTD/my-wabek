import React, { useState } from 'react'
import { ActivityIndicator, FlatList, Pressable, RefreshControl, View } from 'react-native'
import { router } from 'expo-router'
import { useI18n, type Key } from '@/i18n'
import { usePaged } from '@/lib/paged'
import { useMoney } from '@/lib/money'
import { C } from '@/lib/theme'
import { OPEN_STATUSES, ORDER_FILTERS, ORDER_TONE, PAYMENT_TONE, amountDue, type Order, type OrderFilter } from '@/lib/orders'
import { Avatar, Badge, Chips, Empty, Loader, Ltr, Screen, T, TopBar } from '@/components/ui'
import { GateView, SearchBox, useDebounced } from '@/components/CrmKit'
import { usePhone } from '@/lib/usePhone'

interface ListAnswer { orders: Order[]; total: number; counts: Record<string, number> }

export default function Orders() {
  const { t } = useI18n()
  const [filter, setFilter] = useState<OrderFilter>('open')
  const [search, setSearch] = useState('')
  const q = useDebounced(search.trim())
  const list = usePaged<ListAnswer, Order>('/api/commerce/orders', { status: filter === 'all' ? undefined : filter, q }, { pick: r => r.orders, style: 'page1', size: 30, pollMs: 60000 })
  const counts = list.data?.counts || {}
  const countOf = (f: OrderFilter) => (f === 'open' ? OPEN_STATUSES.reduce((a, s) => a + (counts[s] || 0), 0) : counts[f] || 0)

  return (
    <Screen>
      <TopBar title={t('orders_title')} subtitle={list.data ? t('orders_total_n', { n: String(counts.all || 0) }) : undefined} />
      {list.error && !list.data ? (
        <GateView error={list.error} area={t('hub_orders')} onRetry={list.reload} />
      ) : (
        <>
          <View style={{ paddingHorizontal: 16 }}>
            <SearchBox value={search} onChange={setSearch} placeholder={t('orders_search')} />
          </View>
          <View style={{ marginTop: 12 }}>
            <Chips<OrderFilter> value={filter} onChange={setFilter}
              items={ORDER_FILTERS.map(f => ({ key: f, label: f === 'all' ? t('cx_all') : f === 'open' ? t('orders_open') : t(`ord_st_${f}` as Key), count: list.data ? countOf(f) || undefined : undefined }))} />
          </View>
          {list.loading && !list.data ? <Loader /> : (
            <FlatList
              data={list.items}
              keyExtractor={o => o.id}
              contentContainerStyle={{ padding: 16, paddingTop: 12, gap: 10, paddingBottom: 48, flexGrow: 1 }}
              refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={list.refresh} tintColor={C.teal} />}
              onEndReachedThreshold={0.4}
              onEndReached={() => void list.loadMore()}
              ListFooterComponent={list.loadingMore ? <ActivityIndicator color={C.teal} style={{ marginTop: 8 }} /> : undefined}
              renderItem={({ item }) => <OrderRow order={item} />}
              ListEmptyComponent={<Empty icon="bag" title={q ? t('cx_no_results') : t('orders_empty')} subtitle={q ? undefined : t('orders_empty_sub')} />}
            />
          )}
        </>
      )}
    </Screen>
  )
}

function OrderRow({ order }: { order: Order }) {
  const { t, fmtRelative } = useI18n()
  const money = useMoney()
  const { who } = usePhone()
  const name = who(order.customer_name, order.customer_phone, t('orders_no_name'))
  const due = amountDue(order)
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={t('order_n', { n: String(order.number) })} onPress={() => router.push(`/orders/${order.id}`)}
      style={({ pressed }) => [{ flexDirection: 'row', gap: 12, padding: 14, borderRadius: 20, backgroundColor: C.surface, borderWidth: 1, borderColor: C.line }, pressed && { backgroundColor: C.surface2 }]}>
      <Avatar name={name} size={42} />
      <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <T w="semibold" size={15} style={{ flex: 1 }} numberOfLines={1}>{name}</T>
          <Ltr w="bold" size={15}>{money(order.total, order.currency)}</Ltr>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <Ltr size={12} color={C.muted}>{`#${order.number}`}</Ltr>
          <T size={12} color={C.muted}>· {fmtRelative(order.created_at)}</T>
          <View style={{ flex: 1 }} />
          <Badge label={t(`ord_st_${order.status}` as Key)} tone={ORDER_TONE[order.status]} />
          {order.payment_status !== 'paid' && due > 0 && order.status !== 'cancelled' ? <Badge label={t(`pay_st_${order.payment_status}` as Key)} tone={PAYMENT_TONE[order.payment_status] || 'neutral'} /> : null}
        </View>
      </View>
    </Pressable>
  )
}
