// Plans & billing: your plan next to any other plan, from the real plan columns (/api/plans).
import React, { useMemo, useState } from 'react'
import { Platform, RefreshControl, ScrollView, View } from 'react-native'
import { router } from 'expo-router'
import * as WebBrowser from 'expo-web-browser'
import { useI18n } from '@/i18n'
import { useOpsT, type OpsKey } from '@/i18n/ops'
import { API_URL } from '@/lib/api'
import { useApi } from '@/lib/useApi'
import { cellFor, compareRows, type Cell } from '@/lib/ops/logic'
import { COMPARE_GROUPS } from '@/lib/ops/plans'
import type { PublicPlan } from '@/lib/ops/types'
import { C } from '@/lib/theme'
import { Badge, Btn, Card, Chips, ErrorView, Loader, Ltr, Screen, T, Toggle, TopBar } from '@/components/ui'
import { Icon } from '@/components/Icon'
import { useErrorText } from '@/lib/useApi'

type Mine = { plan: { id: string; name: string } | null; features: Record<string, unknown> }

export default function PlansCompare() {
  const o = useOpsT()
  const { fmtNumber } = useI18n()
  const errText = useErrorText()
  const plans = useApi<{ plans: PublicPlan[] }>('/api/plans')
  const mine = useApi<Mine>('/api/billing/plan-features')
  const list = useMemo(() => [...(plans.data?.plans || [])].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0)), [plans.data])
  const currentId = mine.data?.plan?.id || null
  const [picked, setPicked] = useState<string | null>(null)
  const [all, setAll] = useState(false)
  const other = list.find(p => p.id === picked) || list.find(p => p.id !== currentId && (p.price_monthly ?? 0) > (list.find(x => x.id === currentId)?.price_monthly ?? -1)) || list.find(p => p.id !== currentId) || null
  // "Your plan" column: your plan row from /api/plans, else the live feature answer (no plan / custom plan).
  const yours: Record<string, unknown> = list.find(p => p.id === currentId) || mine.data?.features || {}

  const show = (c: Cell) => c.kind === 'yes' ? <Icon name="check" size={16} color={C.success} /> : c.kind === 'no' ? <Icon name="close" size={14} color={C.faint} />
    : <Ltr w="semibold" size={13}>{c.kind === 'unlimited' ? '∞' : fmtNumber(c.value)}</Ltr>
  const billing = () => (Platform.OS === 'ios' ? router.push('/plans') : void WebBrowser.openBrowserAsync(`${API_URL}/dashboard/billing`))
  const price = (p: PublicPlan) => (p.price_monthly ? `${p.currency || 'USD'} ${fmtNumber(Number(p.price_monthly))}${o('pc_per_month')}` : o('pc_free'))

  return (
    <Screen>
      <TopBar title={o('pc_title')} subtitle={mine.data?.plan?.name ? o('pc_current', { name: mine.data.plan.name }) : o('pc_no_plan')} />
      {plans.loading && !plans.data ? <Loader /> : plans.error && !plans.data ? <ErrorView message={errText(plans.error)} onRetry={plans.reload} /> : (
        <ScrollView contentContainerStyle={{ paddingVertical: 12, gap: 12, paddingBottom: 40 }}
          refreshControl={<RefreshControl refreshing={plans.refreshing} onRefresh={() => { void plans.refresh(); void mine.refresh() }} tintColor={C.teal} />}>
          <T size={13} color={C.muted} style={{ paddingHorizontal: 18 }}>{o('pc_pick')}</T>
          <Chips items={list.filter(p => p.id !== currentId).map(p => ({ key: p.id, label: p.name }))} value={other?.id || ''} onChange={setPicked} />
          {other ? (
            <View style={{ paddingHorizontal: 16, gap: 12 }}>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <PlanHead title={o('pc_yours')} name={mine.data?.plan?.name || o('pc_no_plan')} price={list.find(p => p.id === currentId) ? price(list.find(p => p.id === currentId)!) : ''} />
                <PlanHead title={other.is_popular ? o('pc_popular') : o('pc_other')} name={other.name} price={price(other)} highlight />
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 4 }}>
                <T size={13} style={{ flex: 1 }}>{o('pc_show_all')}</T>
                <Toggle value={all} onChange={setAll} label={o('pc_show_all')} />
              </View>
              {COMPARE_GROUPS.map(g => {
                const rows = compareRows([yours, other], g.columns, all)
                if (!rows.length) return null
                return (
                  <Card key={g.id} padded={false} style={{ overflow: 'hidden' }}>
                    <T w="bold" size={13.5} style={{ paddingHorizontal: 14, paddingTop: 12, paddingBottom: 4 }} accessibilityRole="header">{o(`pc_g_${g.id}` as OpsKey)}</T>
                    {rows.map((col, i) => (
                      <View key={col} style={{ flexDirection: 'row', alignItems: 'center', minHeight: 44, paddingHorizontal: 14, borderTopWidth: i === 0 ? 0 : 1, borderTopColor: C.lineSoft }}>
                        <T size={13} style={{ flex: 1, paddingVertical: 8 }}>{o(`pc_${col}` as OpsKey)}</T>
                        <View style={{ width: 72, alignItems: 'center' }}>{show(cellFor(yours, col))}</View>
                        <View style={{ width: 72, alignItems: 'center' }}>{show(cellFor(other, col))}</View>
                      </View>
                    ))}
                  </Card>
                )
              })}
            </View>
          ) : <T size={13.5} color={C.muted} style={{ paddingHorizontal: 18 }}>{o('pc_only_one')}</T>}
          <View style={{ paddingHorizontal: 16 }}>
            <Btn title={o('pc_billing')} icon="card" variant="teal" size="md" onPress={billing} />
          </View>
        </ScrollView>
      )}
    </Screen>
  )
}

function PlanHead({ title, name, price, highlight }: { title: string; name: string; price: string; highlight?: boolean }) {
  return (
    <Card style={[{ flex: 1, gap: 2, padding: 12 }, highlight ? { borderColor: C.teal, borderWidth: 1.5 } : null]}>
      {highlight ? <Badge label={title} tone="brand" /> : <T size={11.5} color={C.muted}>{title}</T>}
      <T w="bold" size={16} numberOfLines={1}>{name}</T>
      {price ? <Ltr size={12} color={C.muted} numberOfLines={1}>{price}</Ltr> : null}
    </Card>
  )
}
