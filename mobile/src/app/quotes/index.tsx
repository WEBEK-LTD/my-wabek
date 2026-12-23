import React, { useState } from 'react'
import { ActivityIndicator, FlatList, Pressable, RefreshControl, View } from 'react-native'
import { router } from 'expo-router'
import { useI18n } from '@/i18n'
import { useGT, type GrowthKey } from '@/i18n/growth'
import { usePaged } from '@/lib/paged'
import { useMoney } from '@/lib/money'
import { C } from '@/lib/theme'
import { QUOTE_FILTERS, QUOTE_TONE, type QuoteFilter } from '@/lib/growth/core'
import type { QuoteRow, QuoteStats } from '@/lib/growth/types'
import { Chips, Empty, Loader, Ltr, Screen, T, TopBar } from '@/components/ui'
import { GateView, SearchBox, useDebounced } from '@/components/CrmKit'
import { Fab, Guard, Tiles, ToneBadge, useCanEdit } from '@/components/GrowthKit'
import { usePhone } from '@/lib/usePhone'

export default function Quotes() {
  const gt = useGT()
  return (
    <Screen>
      <TopBar title={gt('gr_quotes')} subtitle={gt('gr_quotes_sub')} />
      <Guard feature="allow_quotes" perm="growth" area={gt('gr_quotes')}><QuoteList /></Guard>
    </Screen>
  )
}

function QuoteList() {
  const { t, fmtNumber } = useI18n()
  const gt = useGT()
  const money = useMoney()
  const canEdit = useCanEdit('growth')
  const [filter, setFilter] = useState<QuoteFilter>('all')
  const [search, setSearch] = useState('')
  const q = useDebounced(search.trim())
  const list = usePaged<{ quotes: QuoteRow[]; total?: number; stats: QuoteStats }, QuoteRow>('/api/growth/quotes', { status: filter === 'all' ? undefined : filter, q }, { pick: r => r.quotes, style: 'page1', size: 50 })
  const s = list.data?.stats
  // One amount per currency; servers before by_currency send a single total.
  const amounts = (k: 'open_value' | 'accepted_value') => (s?.by_currency?.filter(c => c[k]).map(c => money(c[k], c.currency, { compact: true })).join(' + ')) || money(s?.[k], s?.currency, { compact: true })

  if (list.error && !list.data) return <GateView error={list.error} area={gt('gr_quotes')} onRetry={list.reload} />
  return (
    <View style={{ flex: 1 }}>
      <FlatList
        data={list.items}
        keyExtractor={x => x.id}
        contentContainerStyle={{ paddingBottom: 110, flexGrow: 1 }}
        refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={list.refresh} tintColor={C.teal} />}
        ListHeaderComponent={
          <View style={{ gap: 12, paddingBottom: 10 }}>
            {s ? (
              <Tiles items={[
                { label: gt('gr_q_open_value'), value: amounts('open_value'), tone: 'brand' },
                { label: gt('gr_q_won_value'), value: amounts('accepted_value'), tone: 'success' },
                { label: gt('gr_q_view_rate'), value: s.sent ? `${fmtNumber(Math.round((s.viewed / s.sent) * 100))}%` : '—' },
              ]} />
            ) : null}
            {s && s.limit_month >= 0 ? <T size={12} color={C.muted} style={{ paddingHorizontal: 18 }}>{gt('gr_q_usage', { n: fmtNumber(s.used_this_month), max: fmtNumber(s.limit_month) })}</T> : null}
            <View style={{ paddingHorizontal: 16 }}><SearchBox value={search} onChange={setSearch} placeholder={gt('gr_q_search')} /></View>
            <Chips<QuoteFilter> value={filter} onChange={setFilter} items={QUOTE_FILTERS.map(f => ({ key: f, label: f === 'all' ? t('cx_all') : gt(`gr_qs_${f}` as GrowthKey) }))} />
            {list.loading && !list.data ? <Loader /> : null}
          </View>
        }
        onEndReachedThreshold={0.4}
        onEndReached={() => void list.loadMore()}
        ListFooterComponent={list.loadingMore ? <ActivityIndicator color={C.teal} style={{ marginTop: 12 }} /> : undefined}
        ItemSeparatorComponent={() => <View style={{ height: 10 }} />}
        renderItem={({ item }) => <QuoteCard q={item} />}
        ListEmptyComponent={list.loading && !list.data ? undefined : (
          <Empty icon="doc" title={q || filter !== 'all' ? t('cx_no_results') : gt('gr_q_empty')} subtitle={q || filter !== 'all' ? undefined : gt('gr_q_empty_sub')} />
        )}
      />
      {canEdit ? <Fab label={gt('gr_q_new')} onPress={() => router.push('/quotes/new')} /> : null}
    </View>
  )
}

function QuoteCard({ q }: { q: QuoteRow }) {
  const { fmtRelative, fmtDate } = useI18n()
  const gt = useGT()
  const money = useMoney()
  const { who } = usePhone()
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${q.number} ${q.customer_name || ''}`} onPress={() => router.push(`/quotes/${q.id}`)}
      style={({ pressed }) => [{ marginHorizontal: 16, padding: 14, borderRadius: 20, backgroundColor: C.surface, borderWidth: 1, borderColor: C.line, gap: 8 }, pressed && { opacity: 0.8 }]}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <T w="semibold" size={15} numberOfLines={1}>{who(q.customer_name || q.customer_company, q.customer_phone, gt('gr_q_no_customer'))}</T>
          <T size={12.5} color={C.muted} numberOfLines={1}>{[q.number, q.title].filter(Boolean).join(' · ')}</T>
        </View>
        <View style={{ alignItems: 'flex-end', gap: 2 }}>
          <Ltr w="bold" size={15.5}>{money(q.total, q.currency)}</Ltr>
          <T size={11.5} color={C.muted}>{fmtRelative(q.created_at)}</T>
        </View>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <ToneBadge label={gt(`gr_qs_${q.status}` as GrowthKey)} tone={QUOTE_TONE[q.status] || 'neutral'} />
        {q.view_count > 0 ? <T size={12} color={C.muted}>{gt('gr_q_views', { n: q.view_count })}</T> : null}
        {q.valid_until && (q.status === 'sent' || q.status === 'viewed') ? <T size={12} color={C.muted}>{gt('gr_q_valid_until', { date: fmtDate(q.valid_until) })}</T> : null}
      </View>
    </Pressable>
  )
}
