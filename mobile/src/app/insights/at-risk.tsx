// Customers likely to leave, with churn drivers; one-click win-back and "mark at risk".
// GET /api/crm/insights/customers?view=at_risk; POST /api/crm/insights/winback, /api/crm/insights/at-risk (allow_churn_forecast).
import React, { useState } from 'react'
import { ActivityIndicator, FlatList, Pressable, RefreshControl, View } from 'react-native'
import { router } from 'expo-router'
import { useI18n } from '@/i18n'
import { api } from '@/lib/api'
import { usePaged } from '@/lib/paged'
import { useMoney } from '@/lib/money'
import { useFeatures } from '@/lib/features'
import { C } from '@/lib/theme'
import { useSalesT, type SalesKey } from '@/i18n/sales'
import { Avatar, Badge, Btn, Card, Chips, Empty, Loader, Screen, T, TopBar, useToast } from '@/components/ui'
import { GateView, SearchBox, useDebounced, useRunner } from '@/components/CrmKit'
import { usePhone } from '@/lib/usePhone'

interface Cust {
  id: string; contact_id: string; churn_risk: number; churn_level: 'low' | 'medium' | 'high'; churn_drivers: { key: string; points: number }[]
  rfm_segment: string | null; revenue: number; clv_predicted: number; recency_days: number | null; orders_count: number
  contact: { id: string; name: string | null; phone: string; lifecycle_stage: string; opted_out: boolean } | null
}
type Level = 'all' | 'high' | 'medium'

export default function AtRisk() {
  const { fmtNumber } = useI18n()
  const st = useSalesT()
  const { who } = usePhone()
  const money = useMoney()
  const toast = useToast()
  const { can } = useFeatures()
  const { run, busy } = useRunner(toast)
  const [level, setLevel] = useState<Level>('all')
  const [q, setQ] = useState('')
  const search = useDebounced(q)
  const list = usePaged<{ customers: Cust[]; total: number }, Cust>('/api/crm/insights/customers',
    { view: 'at_risk', level: level === 'all' ? undefined : level, search: search || undefined, sort: 'risk' },
    { pick: r => r.customers, style: 'page1', size: 25 })
  const canEdit = can({ feature: 'allow_churn_forecast', perm: 'insights', need: 'edit' })
  const canWinback = canEdit && can({ feature: 'allow_auto_campaigns' })

  const winback = (c: Cust) => {
    let s = undefined as string | undefined
    void run(`w${c.contact_id}`, async () => {
      const r = await api<{ results: { status: string; code?: string }[]; sent: number }>('/api/crm/insights/winback', { method: 'POST', body: { contact_ids: [c.contact_id] } })
      s = r.results[0]?.status
    }).then(ok => {
      if (!ok) return
      if (s === 'sent') toast(st('in_wb_sent'))
      else toast(st(s === 'already_sent' ? 'in_wb_already' : s === 'skipped' ? 'in_wb_skipped' : 'in_wb_failed'), 'error')
    })
  }
  const markRisk = (c: Cust) => void run(`m${c.contact_id}`, () => api('/api/crm/insights/at-risk', { method: 'POST', body: { contact_ids: [c.contact_id] } }), st('in_marked'), list.silentReload)

  return (
    <Screen>
      <TopBar title={st('in_at_risk')} subtitle={list.data ? st('in_n_customers', { n: fmtNumber(list.total) }) : undefined} />
      <View style={{ paddingHorizontal: 16, gap: 10, paddingBottom: 8 }}>
        <SearchBox value={q} onChange={setQ} placeholder={st('search_customers')} />
      </View>
      <View style={{ paddingBottom: 8 }}>
        <Chips<Level> value={level} onChange={setLevel} items={[{ key: 'all', label: st('in_level_all') }, { key: 'high', label: st('in_level_high') }, { key: 'medium', label: st('in_level_medium') }]} />
      </View>
      {list.loading && !list.data ? <Loader /> : list.error && !list.data ? <GateView error={list.error} area={st('in_title')} onRetry={list.reload} /> : (
        <FlatList data={list.items} keyExtractor={x => x.id}
          contentContainerStyle={{ padding: 16, gap: 12, paddingBottom: 48, flexGrow: 1 }}
          refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={list.refresh} tintColor={C.teal} />}
          onEndReached={() => void list.loadMore()} onEndReachedThreshold={0.4}
          ListFooterComponent={list.loadingMore ? <ActivityIndicator color={C.teal} /> : undefined}
          ListEmptyComponent={<Empty icon="checkCircle" title={st('in_at_risk_empty')} />}
          renderItem={({ item: c }) => {
            const name = who(c.contact?.name, c.contact?.phone)
            return (
              <Card style={{ gap: 8 }}>
                <Pressable accessibilityRole="button" accessibilityLabel={name} onPress={() => router.push({ pathname: '/contact/[id]', params: { id: c.contact_id } })}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <Avatar name={name} size={40} />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <T w="semibold" size={14.5} numberOfLines={1}>{name}</T>
                    <T size={12} color={C.muted} numberOfLines={1}>{[money(c.revenue, null, { compact: true }), st('in_orders', { n: fmtNumber(c.orders_count) }), c.recency_days != null ? st('in_days_ago', { n: fmtNumber(c.recency_days) }) : ''].filter(Boolean).join(' · ')}</T>
                  </View>
                  <View accessibilityLabel={st('in_risk_score', { n: fmtNumber(c.churn_risk) })} style={{ alignItems: 'center' }}>
                    <T w="bold" size={18} color={c.churn_level === 'high' ? C.danger : C.warning}>{fmtNumber(c.churn_risk)}</T>
                    <T size={10} color={C.muted}>{st('in_risk')}</T>
                  </View>
                </Pressable>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                  {c.rfm_segment ? <Badge tone="violet" label={st(`rfm_${c.rfm_segment}` as SalesKey)} /> : null}
                  {c.contact?.lifecycle_stage === 'at_risk' ? <Badge tone="danger" label={st('in_marked_badge')} /> : null}
                  {(c.churn_drivers || []).filter(x => x.points > 0).slice(0, 3).map(x => <Badge key={x.key} tone="warning" label={st(`drv_${x.key}` as SalesKey)} />)}
                </View>
                {canEdit ? (
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    {canWinback && !c.contact?.opted_out ? <Btn title={st('in_winback')} icon="send" size="sm" variant="teal" style={{ flex: 1 }} loading={busy === `w${c.contact_id}`} onPress={() => winback(c)} /> : null}
                    {c.contact?.lifecycle_stage !== 'at_risk' ? <Btn title={st('in_mark')} icon="flag" size="sm" variant="outline" style={{ flex: 1 }} loading={busy === `m${c.contact_id}`} onPress={() => markRisk(c)} /> : null}
                  </View>
                ) : null}
              </Card>
            )
          }} />
      )}
    </Screen>
  )
}
