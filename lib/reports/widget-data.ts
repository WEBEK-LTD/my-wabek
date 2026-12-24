// Data of dashboard widgets (#40): one sales report per period and filter set,
// then each widget picks its metric out of it. Server-only.
import { buildSalesReport, type SalesReport } from './data'
import { localDay, presetRange } from './core/dates'
import { metricDef, type ValueKind, type Widget } from './core/widgets'
import { accountTz, getSettings, type DB } from './server'
import type { RecordAccess } from '@/lib/governance/scope'

export type WidgetData =
  | { kind: 'kpi'; value: number | null; prev: number | null; change: number | null }
  | { kind: 'series'; points: { key: string; value: number }[]; prev: { key: string; value: number }[] | null }
  | { kind: 'items'; items: { key: string; label: string; value: number; sub?: number | null }[] }
  | { kind: 'funnel'; steps: { key: string; label: string; value: number; conversion: number | null }[]; won: number; win_conversion: number | null }
  | { kind: 'empty' }

export interface WidgetResult { data: WidgetData; value_kind: ValueKind; currency: string; range: { from: string; to: string }; locked?: boolean }

const sig = (w: Widget) => JSON.stringify([w.filters.range, w.filters.pipeline_id, w.filters.owner_id, w.filters.source])

export async function widgetResults(db: DB, ownerId: string, widgets: Widget[], advanced: boolean, access: RecordAccess): Promise<Record<string, WidgetResult>> {
  const tz = await accountTz(db, ownerId)
  const settings = await getSettings(db, ownerId)
  const today = localDay(Date.now(), tz)
  const compared = new Set(widgets.filter(w => w.filters.compare).map(sig))
  const reports = new Map<string, Promise<SalesReport>>()
  const out: Record<string, WidgetResult> = {}
  await Promise.all(widgets.map(async w => {
    const def = metricDef(w.metric)
    if (!def) return
    const range = presetRange(w.filters.range, today)
    if (!advanced && (def.tier === 'advanced' || w.filters.owner_id || w.filters.source)) {
      out[w.id] = { data: { kind: 'empty' }, value_kind: def.kind, currency: '', range, locked: true }
      return
    }
    const key = sig(w)
    if (!reports.has(key)) {
      reports.set(key, buildSalesReport(db, ownerId, {
        range, compare: compared.has(key) ? 'previous' : 'none', settings, advanced, access,
        filters: { pipeline_id: w.filters.pipeline_id, owner_id: w.filters.owner_id, source: w.filters.source },
      }))
    }
    const r = await reports.get(key)!
    out[w.id] = { data: pick(r, w), value_kind: def.kind, currency: r.currency, range: r.range }
  }))
  return out
}

const items = (xs: { key: string; label: string; value: number; sub?: number | null }[]): WidgetData => (xs.length ? { kind: 'items', items: xs } : { kind: 'empty' })

/** One widget's data out of a report (exported for tests). */
export function pick(r: SalesReport, w: Widget): WidgetData {
  const k = r.kpis
  // The report may hold a comparison that another widget asked for.
  const vs = w.filters.compare
  const kpiOf = (x: { value: number | null; prev: number | null; change: number | null }): WidgetData => ({ kind: 'kpi', value: x.value, prev: vs ? x.prev : null, change: vs ? x.change : null })
  const series = (f: (p: SalesReport['series'][number]) => number): WidgetData => ({
    kind: 'series', points: r.series.map(p => ({ key: p.bucket, value: f(p) })), prev: vs && r.prev_series ? r.prev_series.map(p => ({ key: p.bucket, value: f(p) })) : null,
  })
  switch (w.metric) {
    case 'revenue': return w.viz === 'kpi' ? kpiOf(k.revenue) : series(p => p.value)
    case 'deals_won': return w.viz === 'kpi' ? kpiOf(k.deals_won) : series(p => p.won)
    case 'new_deals': return w.viz === 'kpi' ? kpiOf(k.new_deals) : series(p => p.created)
    case 'win_rate': return kpiOf(k.win_rate)
    case 'avg_deal': return kpiOf(k.avg_deal)
    case 'sales_cycle': return kpiOf(k.sales_cycle)
    case 'orders_revenue': return kpiOf(k.orders_revenue)
    case 'open_tasks': return kpiOf(k.open_tasks)
    case 'overdue_tasks': return kpiOf(k.overdue_tasks)
    case 'pipeline_value':
      return w.viz === 'kpi' ? kpiOf(k.pipeline_value) : items(r.pipeline.by_stage.filter(s => s.count > 0).map(s => ({ key: s.stage_id, label: s.name, value: s.value, sub: s.count })))
    case 'weighted_forecast':
      return w.viz === 'kpi' ? kpiOf(k.weighted_forecast) : items(r.pipeline.forecast.filter(f => f.count > 0).map(f => ({ key: f.month, label: f.month, value: f.weighted, sub: f.count })))
    case 'lost_reasons': return items(r.win.lost_reasons.map(x => ({ key: x.reason || '__none__', label: x.reason, value: x.count, sub: x.value })))
    case 'stage_funnel':
      return r.funnel && r.funnel.total
        ? { kind: 'funnel', steps: r.funnel.steps.map(s => ({ key: s.stage_id, label: s.name, value: s.reached, conversion: s.conversion })), won: r.funnel.won, win_conversion: r.funnel.win_conversion }
        : { kind: 'empty' }
    case 'stage_velocity': return items((r.velocity || []).filter(v => v.avg_days !== null).map(v => ({ key: v.stage_id, label: v.name, value: v.avg_days!, sub: v.samples })))
    case 'revenue_by_source': return items((r.by_source || []).map(x => ({ key: x.key, label: x.key, value: x.value, sub: x.count })))
    case 'revenue_by_owner': return items((r.by_owner || []).map(x => ({ key: x.key || '__none__', label: x.name, value: x.value, sub: x.count })))
    case 'revenue_by_product': return items((r.by_product || []).map(x => ({ key: x.key, label: x.name, value: x.value, sub: x.quantity })))
    case 'response_time':
      return w.viz === 'kpi' ? { kind: 'kpi', value: r.team_response?.avg_response_min ?? null, prev: null, change: null }
        : items((r.agents || []).filter(a => a.avg_response_min !== null).sort((a, b) => a.avg_response_min! - b.avg_response_min!).map(a => ({ key: a.member_id, label: a.name, value: a.avg_response_min!, sub: a.replies })))
    case 'conversations':
      return w.viz === 'kpi' ? { kind: 'kpi', value: (r.agents || []).reduce((s, a) => s + a.conversations, 0), prev: null, change: null }
        : items((r.agents || []).filter(a => a.conversations > 0).sort((a, b) => b.conversations - a.conversations).map(a => ({ key: a.member_id, label: a.name, value: a.conversations, sub: a.messages_sent })))
    case 'csat':
      return w.viz === 'kpi' ? { kind: 'kpi', value: r.csat?.csat_pct ?? null, prev: null, change: null }
        : items((r.agents || []).filter(a => a.csat_pct !== null).sort((a, b) => b.csat_pct! - a.csat_pct!).map(a => ({ key: a.member_id, label: a.name, value: a.csat_pct!, sub: a.csat_answers })))
    default: return { kind: 'empty' }
  }
}
