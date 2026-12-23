// Dashboard builder (#40): metric catalog and widget validation. Pure; shared
// by the API and the dashboard UI (no server imports).
import { RANGE_PRESETS, type RangePreset } from './dates'

export type Viz = 'kpi' | 'line' | 'bar' | 'pie' | 'funnel' | 'table' | 'leaderboard'
export type ValueKind = 'money' | 'number' | 'percent' | 'minutes' | 'days'
export const VIZZES: readonly Viz[] = ['kpi', 'line', 'bar', 'pie', 'funnel', 'table', 'leaderboard']

export const FILTER_KEYS = ['pipeline_id', 'owner_id', 'source'] as const
export type FilterKey = (typeof FILTER_KEYS)[number]
/** Deals know all three; messages, surveys and tasks only a team member; orders none. */
const DEALS = FILTER_KEYS, MEMBER = ['owner_id'] as const, ACCOUNT = [] as const

export interface MetricDef {
  key: string
  group: 'sales' | 'pipeline' | 'team' | 'orders' | 'work'
  kind: ValueKind
  viz: Viz[]
  /** 'advanced' metrics need allow_advanced_reports. */
  tier: 'basic' | 'advanced'
  /** Higher is worse (response time, overdue tasks): trend colours flip. */
  inverse?: boolean
  /** The filters the figure can follow. */
  filters: readonly FilterKey[]
  /** 'now' = the state at this moment, whatever the period; 'compare' = also computed for the period before. */
  period: 'now' | 'range' | 'compare'
}

export const METRICS = [
  { key: 'revenue', group: 'sales', kind: 'money', viz: ['kpi', 'line', 'bar'], tier: 'basic', filters: DEALS, period: 'compare' },
  { key: 'deals_won', group: 'sales', kind: 'number', viz: ['kpi', 'line', 'bar'], tier: 'basic', filters: DEALS, period: 'compare' },
  { key: 'new_deals', group: 'sales', kind: 'number', viz: ['kpi', 'line', 'bar'], tier: 'basic', filters: DEALS, period: 'compare' },
  { key: 'win_rate', group: 'sales', kind: 'percent', viz: ['kpi'], tier: 'basic', filters: DEALS, period: 'compare' },
  { key: 'avg_deal', group: 'sales', kind: 'money', viz: ['kpi'], tier: 'basic', filters: DEALS, period: 'compare' },
  { key: 'pipeline_value', group: 'pipeline', kind: 'money', viz: ['kpi', 'bar', 'pie', 'table'], tier: 'basic', filters: DEALS, period: 'now' },
  { key: 'weighted_forecast', group: 'pipeline', kind: 'money', viz: ['kpi', 'bar', 'table'], tier: 'basic', filters: DEALS, period: 'now' },
  { key: 'lost_reasons', group: 'sales', kind: 'number', viz: ['pie', 'bar', 'table'], tier: 'basic', filters: DEALS, period: 'range' },
  { key: 'sales_cycle', group: 'sales', kind: 'days', viz: ['kpi'], tier: 'advanced', inverse: true, filters: DEALS, period: 'compare' },
  { key: 'stage_funnel', group: 'pipeline', kind: 'number', viz: ['funnel', 'table'], tier: 'advanced', filters: DEALS, period: 'range' },
  { key: 'stage_velocity', group: 'pipeline', kind: 'days', viz: ['bar', 'table'], tier: 'advanced', inverse: true, filters: DEALS, period: 'range' },
  { key: 'revenue_by_source', group: 'sales', kind: 'money', viz: ['pie', 'bar', 'table'], tier: 'advanced', filters: DEALS, period: 'range' },
  { key: 'revenue_by_owner', group: 'team', kind: 'money', viz: ['leaderboard', 'bar', 'table'], tier: 'advanced', filters: DEALS, period: 'range' },
  { key: 'revenue_by_product', group: 'orders', kind: 'money', viz: ['bar', 'pie', 'table'], tier: 'advanced', filters: ACCOUNT, period: 'range' },
  { key: 'response_time', group: 'team', kind: 'minutes', viz: ['kpi', 'leaderboard', 'table'], tier: 'advanced', inverse: true, filters: MEMBER, period: 'range' },
  { key: 'conversations', group: 'team', kind: 'number', viz: ['kpi', 'leaderboard', 'table'], tier: 'advanced', filters: MEMBER, period: 'range' },
  { key: 'csat', group: 'team', kind: 'percent', viz: ['kpi', 'leaderboard', 'table'], tier: 'advanced', filters: MEMBER, period: 'range' },
  { key: 'orders_revenue', group: 'orders', kind: 'money', viz: ['kpi'], tier: 'basic', filters: ACCOUNT, period: 'compare' },
  { key: 'open_tasks', group: 'work', kind: 'number', viz: ['kpi'], tier: 'basic', filters: MEMBER, period: 'now' },
  { key: 'overdue_tasks', group: 'work', kind: 'number', viz: ['kpi'], tier: 'basic', inverse: true, filters: MEMBER, period: 'now' },
] as const satisfies readonly MetricDef[]

export type MetricKey = (typeof METRICS)[number]['key']
export const METRIC_KEYS: MetricKey[] = METRICS.map(m => m.key)
export const metricDef = (k: string): (MetricDef & { key: MetricKey }) | undefined => (METRICS as readonly (MetricDef & { key: MetricKey })[]).find(m => m.key === k)

/** Filters that can be chosen for a metric; owner and source need the advanced reports. */
export const filtersFor = (metric: string, advanced: boolean): FilterKey[] =>
  (metricDef(metric)?.filters || []).filter(k => advanced || k === 'pipeline_id')
/** Filters that are chosen but that the metric cannot follow. */
export const ignoredFilters = (metric: MetricKey, f: Partial<Record<FilterKey, string | null>>): FilterKey[] =>
  FILTER_KEYS.filter(k => f[k] && !metricDef(metric)!.filters.includes(k))

/** Stage conversion is counted in one pipeline: the chosen one, else this one. */
export const defaultPipeline = <P extends { is_default: boolean }>(list: readonly P[]): P | undefined => list.find(p => p.is_default) || list[0]

export const WIDTHS = [3, 4, 6, 8, 12] as const
export const MAX_WIDGETS = 24

export interface WidgetFilters { range: RangePreset; compare: boolean; pipeline_id: string | null; owner_id: string | null; source: string | null }
export interface Widget { id: string; metric: MetricKey; viz: Viz; w: number; h: number; title: string | null; filters: WidgetFilters }

/** A widget's settings without those its metric cannot use, so that a tile never promises what it does not show. */
export function fitFilters(metric: string, f: WidgetFilters, advanced = true): WidgetFilters {
  const can = filtersFor(metric, advanced)
  const keep = (k: FilterKey) => (can.includes(k) ? f[k] : null)
  return { range: f.range, compare: f.compare && metricDef(metric)?.period === 'compare', pipeline_id: keep('pipeline_id'), owner_id: keep('owner_id'), source: keep('source') }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ID = /^[A-Za-z0-9_-]{1,32}$/

/** Default size for a visualisation. */
export function defaultSize(viz: Viz): { w: number; h: number } {
  if (viz === 'kpi') return { w: 3, h: 1 }
  if (viz === 'line') return { w: 8, h: 2 }
  if (viz === 'table' || viz === 'leaderboard') return { w: 6, h: 2 }
  return { w: 4, h: 2 }
}

/** Snap a width to the allowed column spans. */
export const snapWidth = (w: number) => WIDTHS.reduce((best, x) => (Math.abs(x - w) < Math.abs(best - w) ? x : best), 6 as number)

export function sanitizeWidget(raw: unknown, i: number): Widget | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const def = metricDef(String(r.metric))
  if (!def) return null
  const viz = (def.viz as Viz[]).includes(r.viz as Viz) ? (r.viz as Viz) : def.viz[0]
  const size = defaultSize(viz)
  const w = Number.isFinite(Number(r.w)) ? snapWidth(Number(r.w)) : size.w
  const h = Number.isFinite(Number(r.h)) ? Math.max(1, Math.min(4, Math.round(Number(r.h)))) : size.h
  const f = (r.filters && typeof r.filters === 'object' ? r.filters : {}) as Record<string, unknown>
  const title = typeof r.title === 'string' && r.title.trim() ? r.title.trim().slice(0, 80) : null
  return {
    id: typeof r.id === 'string' && ID.test(r.id) ? r.id : `w${i + 1}`,
    metric: def.key, viz, w, h, title,
    filters: fitFilters(def.key, {
      range: (RANGE_PRESETS as readonly string[]).includes(String(f.range)) ? (f.range as RangePreset) : '30d',
      compare: f.compare === true,
      pipeline_id: typeof f.pipeline_id === 'string' && UUID.test(f.pipeline_id) ? f.pipeline_id : null,
      owner_id: typeof f.owner_id === 'string' && UUID.test(f.owner_id) ? f.owner_id : null,
      source: typeof f.source === 'string' && f.source.trim() ? f.source.trim().toLowerCase().slice(0, 40) : null,
    }),
  }
}

/** Clean a widget list: unknown metrics dropped, ids made unique, at most MAX_WIDGETS. */
export function sanitizeWidgets(raw: unknown): Widget[] {
  const out: Widget[] = []
  const seen = new Set<string>()
  for (const [i, r] of (Array.isArray(raw) ? raw : []).slice(0, MAX_WIDGETS).entries()) {
    const w = sanitizeWidget(r, i)
    if (!w) continue
    let id = w.id
    for (let n = 2; seen.has(id); n++) id = `${w.id.slice(0, 28)}_${n}`
    seen.add(id)
    out.push({ ...w, id })
  }
  return out
}

/** Widgets the plan allows (advanced metrics need the advanced reports flag). */
export const allowedWidgets = (ws: Widget[], advanced: boolean) => ws.filter(w => advanced || metricDef(w.metric)?.tier === 'basic')

/** A starter layout for a new dashboard. */
export function starterWidgets(advanced: boolean): Widget[] {
  const base: Omit<Widget, 'filters'>[] = [
    { id: 'w1', metric: 'revenue', viz: 'kpi', w: 3, h: 1, title: null },
    { id: 'w2', metric: 'deals_won', viz: 'kpi', w: 3, h: 1, title: null },
    { id: 'w3', metric: 'win_rate', viz: 'kpi', w: 3, h: 1, title: null },
    { id: 'w4', metric: 'pipeline_value', viz: 'kpi', w: 3, h: 1, title: null },
    { id: 'w5', metric: 'revenue', viz: 'line', w: 8, h: 2, title: null },
    { id: 'w6', metric: 'lost_reasons', viz: 'pie', w: 4, h: 2, title: null },
    ...(advanced ? [
      { id: 'w7', metric: 'stage_funnel', viz: 'funnel', w: 6, h: 2, title: null },
      { id: 'w8', metric: 'revenue_by_owner', viz: 'leaderboard', w: 6, h: 2, title: null },
    ] as Omit<Widget, 'filters'>[] : []),
  ]
  return base.map(w => ({ ...w, filters: fitFilters(w.metric, { range: '30d', compare: w.viz === 'kpi', pipeline_id: null, owner_id: null, source: null }) }))
}

export const DASHBOARD_ROLES = ['owner', 'admin', 'agent', 'viewer'] as const
export type DashboardRole = (typeof DASHBOARD_ROLES)[number]
export const cleanRoles = (raw: unknown): DashboardRole[] =>
  Array.from(new Set((Array.isArray(raw) ? raw : []).filter((r): r is DashboardRole => (DASHBOARD_ROLES as readonly string[]).includes(String(r)))))

/** Moves item `from` to index `to` (drag-and-drop reorder). */
export function moveItem<T>(list: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || from >= list.length) return list
  const copy = [...list]
  const [x] = copy.splice(from, 1)
  copy.splice(Math.max(0, Math.min(copy.length, to)), 0, x)
  return copy
}
