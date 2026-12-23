// Sales reports overview: KPIs, pipeline funnel, revenue by period, team leaderboard.
// GET /api/reports/sales (allow_sales_reports + reports section), /api/reports/leaderboard (allow_sales_goals).
import React, { useState } from 'react'
import { View } from 'react-native'
import { router } from 'expo-router'
import { useI18n } from '@/i18n'
import { useApi } from '@/lib/useApi'
import { useMoney } from '@/lib/money'
import { useFeatures } from '@/lib/features'
import { C } from '@/lib/theme'
import { REPORT_PRESETS, maxOf, pctOf, squeeze, type ReportPreset } from '@/lib/sales/logic'
import { useSalesT, type SalesKey } from '@/i18n/sales'
import { Avatar, Card, Chips, Ltr, T } from '@/components/ui'
import { CardTitle } from '@/components/CrmKit'
import { AreaScreen, BarRow, Grid, Kpi, NavCard } from '@/components/SalesKit'

interface K { value: number | null; prev: number | null; change: number | null }
interface Report {
  currency: string; advanced: boolean
  kpis: Record<'revenue' | 'deals_won' | 'new_deals' | 'win_rate' | 'avg_deal' | 'sales_cycle' | 'pipeline_value' | 'weighted_forecast' | 'orders_revenue' | 'open_tasks' | 'overdue_tasks', K>
  series: { bucket: string; value: number; won: number; created: number }[]
  pipeline: { open_count: number; open_value: number; weighted_value: number; by_stage: { stage_id: string; name: string; color: string | null; count: number; value: number }[] }
  win: { won: number; lost: number; win_rate: number | null; lost_reasons: { reason: string; count: number; value: number }[] }
  funnel: { pipeline_id: string; steps: { stage_id: string; name: string; color: string | null; reached: number; conversion: number | null }[]; won: number; total: number; win_conversion: number | null } | null
  by_owner: { key: string; name: string; count: number; value: number }[] | null
  options: { pipelines: { id: string; name: string }[] }
}
interface Board { currency: string; me: string; rows: { member_id: string; name: string; value: number; rank: number }[] }

export default function Reports() {
  const { fmtNumber, fmtDate } = useI18n()
  const st = useSalesT()
  const money = useMoney()
  const { can } = useFeatures()
  const [preset, setPreset] = useState<ReportPreset>('30d')
  const r = useApi<{ report: Report; access: { advanced: boolean; dashboards: boolean; goals: boolean } }>('/api/reports/sales', { query: { preset, granularity: preset === '7d' || preset === '30d' || preset === 'mtd' ? 'day' : preset === 'ytd' ? 'month' : 'week' } })
  const goals = can({ feature: 'allow_sales_goals', perm: 'reports' })
  const board = useApi<Board>(goals ? '/api/reports/leaderboard' : null, { query: { metric: 'revenue', preset } })
  const rep = r.data?.report
  const cur = rep?.currency || ''
  const m = (v: number | null | undefined) => (v == null ? '—' : money(v, cur, { compact: true }))
  const n = (v: number | null | undefined) => (v == null ? '—' : fmtNumber(v))
  const pct = (v: number | null | undefined) => (v == null ? '—' : `${fmtNumber(Math.round(v * 10) / 10)}%`)

  const nav = [
    goals ? { key: 'goals', icon: 'trophy' as const, title: st('rp_goals'), subtitle: st('rp_goals_sub'), onPress: () => router.push('/reports/goals') } : null,
    can({ feature: 'allow_sales_goals' }) ? { key: 'comm', icon: 'cash' as const, title: st('rp_commission'), subtitle: st('rp_commission_sub'), onPress: () => router.push('/reports/commission') } : null,
    can({ feature: 'allow_morning_brief' }) ? { key: 'brief', icon: 'sun' as const, title: st('rp_brief'), subtitle: st('rp_brief_sub'), onPress: () => router.push('/reports/brief') } : null,
    can({ feature: 'allow_weekly_report', perm: 'reports' }) ? { key: 'weekly', icon: 'mail' as const, title: st('rp_weekly'), subtitle: st('rp_weekly_sub'), onPress: () => router.push('/reports/weekly') } : null,
    can({ feature: 'allow_custom_dashboards', perm: 'reports' }) ? { key: 'dash', icon: 'grid' as const, title: st('rp_dashboards'), subtitle: st('rp_dashboards_sub'), onPress: () => router.push('/reports/dashboards') } : null,
  ].filter(Boolean) as Parameters<typeof NavCard>[0]['items']

  const series = squeeze((rep?.series || []).map(p => ({ bucket: p.bucket, value: p.value })), 12)
  const sMax = maxOf(series.map(p => p.value))
  const steps = rep?.funnel?.steps?.length ? rep.funnel.steps.map(s => ({ key: s.stage_id, name: s.name, color: s.color, v: s.reached, sub: s.conversion })) : null
  const pipelines = rep?.options.pipelines || []
  const funnelNote = steps ? [
    pipelines.length > 1 && pipelines.find(p => p.id === rep?.funnel?.pipeline_id)?.name,
    rep?.funnel?.win_conversion != null && st('rp_win_conversion', { pct: pct(rep.funnel.win_conversion) }),
  ].filter(Boolean).join(' · ') : ''
  const stages = rep?.pipeline.by_stage || []
  const leaders = board.data?.rows?.length ? board.data.rows.slice(0, 10).map(x => ({ id: x.member_id, name: x.name, value: x.value, rank: x.rank, me: x.member_id === board.data?.me }))
    : (rep?.by_owner || []).slice(0, 10).map((x, i) => ({ id: x.key, name: x.name, value: x.value, rank: i + 1, me: false }))
  const lMax = maxOf(leaders.map(x => x.value))

  return (
    <AreaScreen title={st('rp_title')} area={st('rp_title')} loading={r.loading && !r.data} error={!r.data ? r.error : null}
      onRetry={r.reload} refreshing={r.refreshing} onRefresh={() => { r.refresh(); board.refresh() }}>
      <View style={{ marginHorizontal: -16 }}>
        <Chips<ReportPreset> value={preset} onChange={setPreset} items={REPORT_PRESETS.map(p => ({ key: p, label: st(`rp_preset_${p}` as SalesKey) }))} />
      </View>
      {rep ? (
        <>
          <Grid>
            <Kpi label={st('rp_revenue')} value={m(rep.kpis.revenue.value)} change={rep.kpis.revenue.change} tone={C.success} />
            <Kpi label={st('rp_deals_won')} value={n(rep.kpis.deals_won.value)} change={rep.kpis.deals_won.change} />
            <Kpi label={st('rp_new_deals')} value={n(rep.kpis.new_deals.value)} change={rep.kpis.new_deals.change} />
            <Kpi label={st('rp_win_rate')} value={pct(rep.kpis.win_rate.value)} change={rep.kpis.win_rate.change} />
            <Kpi label={st('rp_avg_deal')} value={m(rep.kpis.avg_deal.value)} change={rep.kpis.avg_deal.change} />
            <Kpi label={st('rp_pipeline')} value={m(rep.kpis.pipeline_value.value)} />
            <Kpi label={st('rp_forecast')} value={m(rep.kpis.weighted_forecast.value)} />
            {rep.advanced ? <Kpi label={st('rp_cycle')} value={rep.kpis.sales_cycle.value == null ? '—' : st('rp_days', { n: fmtNumber(Math.round(rep.kpis.sales_cycle.value)) })} change={rep.kpis.sales_cycle.change} inverse />
              : <Kpi label={st('rp_overdue_tasks')} value={n(rep.kpis.overdue_tasks.value)} inverse />}
          </Grid>

          <Card>
            <CardTitle>{st('rp_revenue_by_period')}</CardTitle>
            {series.every(p => !p.value) ? <T size={13} color={C.muted}>{st('rp_no_revenue')}</T> : (
              <View accessibilityLabel={st('rp_revenue_by_period')} style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 4, height: 130, paddingTop: 8 }}>
                {series.map(p => (
                  <View key={p.bucket} style={{ flex: 1, alignItems: 'center', gap: 4 }}>
                    <View style={{ width: '100%', height: Math.max(2, pctOf(p.value, sMax) * 1.0), borderRadius: 4, backgroundColor: p.value ? C.teal : C.lineSoft }} />
                    <Ltr size={9.5} color={C.muted} numberOfLines={1}>{fmtDate(`${p.bucket.slice(0, 10)}T12:00:00`, { day: 'numeric', month: 'numeric' })}</Ltr>
                  </View>
                ))}
              </View>
            )}
          </Card>

          <Card>
            <CardTitle right={<Ltr size={12} color={C.muted}>{`${n(rep.pipeline.open_count)} · ${m(rep.pipeline.open_value)}`}</Ltr>}>{steps ? st('rp_funnel') : st('rp_by_stage')}</CardTitle>
            {steps ? (() => {
              const fMax = maxOf(steps.map(s => s.v))
              return steps.map(s => <BarRow key={s.key} label={s.name} value={n(s.v)} pct={pctOf(s.v, fMax)} color={s.color || C.teal} sub={s.sub == null ? undefined : st('rp_conversion', { pct: pct(s.sub) })} />)
            })() : stages.length === 0 ? <T size={13} color={C.muted}>{st('rp_no_deals')}</T> : (() => {
              const bMax = maxOf(stages.map(s => s.value))
              return stages.map(s => <BarRow key={s.stage_id} label={s.name} value={m(s.value)} pct={pctOf(s.value, bMax)} color={s.color || C.teal} sub={st('rp_n_deals', { n: n(s.count) })} />)
            })()}
            {funnelNote ? <T size={12} color={C.muted} style={{ marginTop: 6 }}>{funnelNote}</T> : null}
          </Card>

          {leaders.length ? (
            <Card>
              <CardTitle>{st('rp_leaderboard')}</CardTitle>
              {leaders.map(x => (
                <View key={x.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <Ltr w="bold" size={13} color={x.rank <= 3 ? C.warning : C.muted} style={{ width: 22, textAlign: 'center' }}>{String(x.rank)}</Ltr>
                  <Avatar name={x.name} size={30} />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <BarRow label={x.me ? `${x.name} · ${st('rp_you')}` : x.name} value={m(x.value)} pct={pctOf(x.value, lMax)} color={x.me ? C.violet : C.teal} />
                  </View>
                </View>
              ))}
            </Card>
          ) : null}

          {rep.win.lost_reasons.length ? (
            <Card>
              <CardTitle>{st('rp_lost_reasons')}</CardTitle>
              {(() => {
                const lMx = maxOf(rep.win.lost_reasons.map(x => x.count))
                return rep.win.lost_reasons.slice(0, 6).map(x => <BarRow key={x.reason} label={x.reason || st('rp_no_reason')} value={n(x.count)} pct={pctOf(x.count, lMx)} color={C.dangerDot} />)
              })()}
            </Card>
          ) : null}

          <NavCard items={nav} />
        </>
      ) : null}
    </AreaScreen>
  )
}
