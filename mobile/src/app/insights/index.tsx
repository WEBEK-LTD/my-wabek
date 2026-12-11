// Customer insights overview: next-month forecast, churn summary, links to the lists.
// GET /api/crm/insights/overview (insights section; any of allow_churn_forecast / allow_rfm / allow_photo_reco).
import React from 'react'
import { View } from 'react-native'
import { router } from 'expo-router'
import { useI18n } from '@/i18n'
import { api } from '@/lib/api'
import { useApi } from '@/lib/useApi'
import { useMoney } from '@/lib/money'
import { C } from '@/lib/theme'
import { useSalesT, type SalesKey } from '@/i18n/sales'
import { Btn, Card, Empty, Ltr, T, useToast } from '@/components/ui'
import { CardTitle, InfoRow, useRunner } from '@/components/CrmKit'
import { AreaScreen, BarRow, Grid, Kpi, NavCard } from '@/components/SalesKit'
import { pctOf } from '@/lib/sales/logic'

interface Overview {
  run: {
    created_at: string; customers: number; currency: string | null
    segments: Record<string, { count: number; revenue: number; clv: number }>
    stats: { revenue_total: number; clv_predicted_total: number; churn: { low: number; medium: number; high: number }; revenue_at_risk: number }
    forecast: { month?: string; total?: number; low?: number; high?: number; parts?: { run_rate: number; pipeline: number; recurring: number }; drivers?: { key: string; value: number }[] }
  } | null
  features: { churn: boolean; rfm: boolean; photo: boolean }
  photo_usage: { used: number; limit: number }
  no_show: unknown[]
  can_edit: boolean
}

export default function Insights() {
  const { fmtNumber, fmtDate, fmtRelative } = useI18n()
  const st = useSalesT()
  const money = useMoney()
  const toast = useToast()
  const { run, busy } = useRunner(toast)
  const r = useApi<Overview>('/api/crm/insights/overview')
  const d = r.data
  const cur = d?.run?.currency || ''
  const f = d?.run?.forecast
  const churn = d?.run?.stats.churn
  const total = churn ? churn.low + churn.medium + churn.high : 0

  const nav = d ? [
    d.features.churn ? { key: 'risk', icon: 'alert' as const, title: st('in_at_risk'), subtitle: st('in_at_risk_sub'), tone: [C.dangerBg, C.danger] as [string, string], onPress: () => router.push('/insights/at-risk') } : null,
    d.features.rfm ? { key: 'rfm', icon: 'users' as const, title: st('in_segments'), subtitle: st('in_segments_sub'), onPress: () => router.push('/insights/segments') } : null,
    { key: 'noshow', icon: 'calendar' as const, title: st('in_noshow'), subtitle: st('in_noshow_sub', { n: fmtNumber(d.no_show.length) }), tone: [C.warningBg, C.warning] as [string, string], onPress: () => router.push('/insights/no-show') },
    d.features.photo ? { key: 'photo', icon: 'image' as const, title: st('in_photos'), subtitle: st('in_photos_sub', { used: fmtNumber(d.photo_usage.used), limit: d.photo_usage.limit < 0 ? '∞' : fmtNumber(d.photo_usage.limit) }), tone: [C.violetBg, C.violet] as [string, string], onPress: () => router.push('/insights/photos') } : null,
  ].filter(Boolean) as Parameters<typeof NavCard>[0]['items'] : []

  return (
    <AreaScreen title={st('in_title')} subtitle={d?.run ? st('in_updated', { when: fmtRelative(d.run.created_at) }) : undefined} area={st('in_title')}
      loading={r.loading && !d} error={!d ? r.error : null} onRetry={r.reload} refreshing={r.refreshing} onRefresh={r.refresh}>
      {d && !d.run ? (
        <Empty icon="sparkle" title={st('in_never')} subtitle={st('in_never_sub')}
          action={d.features.churn || d.features.rfm ? { label: st('in_compute'), onPress: () => void run('re', () => api('/api/crm/insights/recompute', { method: 'POST' }), st('in_computed'), r.silentReload) } : undefined} />
      ) : null}
      {d?.run ? (
        <>
          {f?.total != null ? (
            <Card>
              <CardTitle>{st('in_forecast', { month: f.month ? fmtDate(`${f.month.slice(0, 10)}T12:00:00`, { month: 'long', year: 'numeric' }) : '' })}</CardTitle>
              <Ltr w="bold" size={28} color={C.success}>{money(f.total, cur)}</Ltr>
              {f.low != null && f.high != null ? <Ltr size={12.5} color={C.muted}>{`${money(f.low, cur, { compact: true })} – ${money(f.high, cur, { compact: true })}`}</Ltr> : null}
              {f.parts ? (
                <View style={{ marginTop: 8 }}>
                  {(['run_rate', 'pipeline', 'recurring'] as const).map(k => (
                    <BarRow key={k} label={st(`in_part_${k}` as SalesKey)} value={money(f.parts![k], cur, { compact: true })} pct={pctOf(f.parts![k], f.total || 1)} color={k === 'pipeline' ? C.violet : k === 'recurring' ? C.blue : C.teal} />
                  ))}
                </View>
              ) : null}
              {(f.drivers || []).filter(x => x.key.startsWith('trend') || x.key === 'few_months' || x.key === 'undated_deals').map(x => (
                <T key={x.key} size={12} color={C.muted}>{st(`in_driver_${x.key}` as SalesKey, { n: fmtNumber(Math.abs(Math.round(x.value * (x.key.startsWith('trend') ? 100 : 1)))) })}</T>
              ))}
            </Card>
          ) : null}
          {d.features.churn && churn ? (
            <Card>
              <CardTitle>{st('in_churn')}</CardTitle>
              <Grid>
                <Kpi label={st('in_level_high')} value={fmtNumber(churn.high)} tone={C.danger} />
                <Kpi label={st('in_level_medium')} value={fmtNumber(churn.medium)} tone={C.warning} />
              </Grid>
              <View style={{ marginTop: 8 }}>
                <InfoRow label={st('in_level_low')} value={fmtNumber(churn.low)} />
                <InfoRow label={st('in_revenue_at_risk')} value={money(d.run.stats.revenue_at_risk, cur)} valueColor={C.danger} />
                <InfoRow label={st('in_customers')} value={fmtNumber(total)} last />
              </View>
            </Card>
          ) : null}
          <NavCard items={nav} />
          {d.features.churn || d.features.rfm ? (
            <Btn title={st('in_recompute')} icon="refresh" variant="outline" size="md" loading={busy === 're'}
              onPress={() => void run('re', () => api('/api/crm/insights/recompute', { method: 'POST' }), st('in_computed'), r.silentReload)} />
          ) : null}
        </>
      ) : null}
    </AreaScreen>
  )
}
