// One custom dashboard, read-only: GET /api/reports/dashboards/:id, then POST /api/reports/dashboards/data for its widgets.
import React, { useCallback, useEffect, useState } from 'react'
import { View } from 'react-native'
import { useLocalSearchParams } from 'expo-router'
import { useI18n } from '@/i18n'
import { api } from '@/lib/api'
import { useApi, useErrorText } from '@/lib/useApi'
import { useMoney } from '@/lib/money'
import { C } from '@/lib/theme'
import { maxOf, pctOf } from '@/lib/sales/logic'
import { useSalesT, type SalesKey } from '@/i18n/sales'
import { Card, ErrorView, Loader, Ltr, T } from '@/components/ui'
import { CardTitle } from '@/components/CrmKit'
import { AreaScreen, BarRow } from '@/components/SalesKit'

interface Widget { id: string; metric: string; viz: string; title: string | null }
type Data =
  | { kind: 'kpi'; value: number | null; prev: number | null; change: number | null }
  | { kind: 'series'; points: { key: string; value: number }[] }
  | { kind: 'items'; items: { key: string; label: string; value: number }[] }
  | { kind: 'funnel'; steps: { key: string; label: string; value: number; conversion: number | null }[] }
  | { kind: 'empty' }
interface Result { data: Data; value_kind: 'money' | 'number' | 'percent' | 'minutes' | 'days'; currency: string; locked?: boolean }

export default function DashboardView() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { fmtNumber, fmtDate } = useI18n()
  const st = useSalesT()
  const money = useMoney()
  const d = useApi<{ dashboard: { name: string; description: string | null; widgets: Widget[] } }>(id ? `/api/reports/dashboards/${id}` : null)
  const [results, setResults] = useState<Record<string, Result> | null>(null)
  const [failed, setFailed] = useState<unknown>(null)
  const errText = useErrorText()
  const widgets = d.data?.dashboard.widgets || []

  const loadData = useCallback(async () => {
    setFailed(null)
    if (!widgets.length) { setResults({}); return }
    try { setResults((await api<{ results: Record<string, Result> }>('/api/reports/dashboards/data', { method: 'POST', body: { widgets } })).results) } catch (e) { setFailed(e) }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(widgets)])
  useEffect(() => { if (d.data) void loadData() }, [d.data, loadData])

  const fmt = (v: number | null | undefined, r: Result) => {
    if (v == null) return '—'
    if (r.value_kind === 'money') return money(v, r.currency, { compact: true })
    if (r.value_kind === 'percent') return `${fmtNumber(Math.round(v * 10) / 10)}%`
    if (r.value_kind === 'minutes') return st('unit_min', { n: fmtNumber(Math.round(v)) })
    if (r.value_kind === 'days') return st('rp_days', { n: fmtNumber(Math.round(v * 10) / 10) })
    return fmtNumber(v)
  }
  const title = (w: Widget) => w.title || st(`rp_metric_${w.metric}` as SalesKey)

  return (
    <AreaScreen title={d.data?.dashboard.name || st('rp_dashboards')} subtitle={d.data?.dashboard.description || undefined} area={st('rp_dashboards')}
      loading={d.loading && !d.data} error={!d.data ? d.error : null} onRetry={d.reload} refreshing={d.refreshing} onRefresh={d.refresh}>
      {failed ? <ErrorView message={errText(failed)} onRetry={() => { setResults(null); void loadData() }} /> : results === null ? <Loader /> : widgets.map(w => {
        const r = results[w.id]
        if (!r) return null
        const data = r.data
        return (
          <Card key={w.id}>
            <CardTitle>{title(w)}</CardTitle>
            {r.locked ? <T size={13} color={C.muted}>{st('db_locked')}</T>
              : data.kind === 'kpi' ? (
                <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 10 }}>
                  <Ltr w="bold" size={26}>{fmt(data.value, r)}</Ltr>
                  {data.change != null ? <Ltr w="semibold" size={13} color={data.change >= 0 ? C.success : C.danger}>{`${data.change >= 0 ? '▲' : '▼'} ${Math.abs(Math.round(data.change * 10) / 10)}%`}</Ltr> : null}
                </View>
              ) : data.kind === 'series' ? (() => {
                const pts = data.points.slice(-12), mx = maxOf(pts.map(p => p.value))
                return pts.map(p => <BarRow key={p.key} label={fmtDate(`${p.key.slice(0, 10)}T12:00:00`, { day: 'numeric', month: 'short' })} value={fmt(p.value, r)} pct={pctOf(p.value, mx)} />)
              })() : data.kind === 'items' ? (() => {
                const items = data.items.slice(0, 10), mx = maxOf(items.map(p => p.value))
                return items.length ? items.map(p => <BarRow key={p.key} label={p.label || p.key} value={fmt(p.value, r)} pct={pctOf(p.value, mx)} />) : <T size={13} color={C.muted}>{st('db_no_data')}</T>
              })() : data.kind === 'funnel' ? (() => {
                const mx = maxOf(data.steps.map(p => p.value))
                return data.steps.map(p => <BarRow key={p.key} label={p.label} value={fmtNumber(p.value)} pct={pctOf(p.value, mx)} sub={p.conversion == null ? undefined : st('rp_conversion', { pct: `${fmtNumber(Math.round(p.conversion * 10) / 10)}%` })} />)
              })() : <T size={13} color={C.muted}>{st('db_no_data')}</T>}
          </Card>
        )
      })}
    </AreaScreen>
  )
}
