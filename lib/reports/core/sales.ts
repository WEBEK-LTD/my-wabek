// Sales report maths (#39) over plain rows — no database access. Every amount
// is converted to the report currency by `conv`; a deal whose currency has no
// exchange rate is counted (deals) but left out of the money totals and
// reported in `unconverted`.
import { bucketOf, bucketsFor, type DayRange, type Granularity } from './dates'

export interface DealRow {
  id: string; pipeline_id: string; stage_id: string; title?: string | null
  value: number | string; currency: string; probability: number | null
  status: 'open' | 'won' | 'lost'; lost_reason: string | null; source: string | null
  owner_member_id: string | null; contact_id: string | null
  created_at: string; closed_at: string | null; stage_changed_at?: string | null; expected_close_date: string | null
}
export interface StageRow { id: string; pipeline_id: string; name: string; position: number; probability: number; color?: string | null }
export interface StageChange { deal_id: string; created_at: string; data: { from?: string | null; to?: string | null } | null }

/** amount in `currency` → report currency; null when no rate is known. */
export type Converter = (amount: number, currency: string) => number | null

const num = (v: unknown) => { const n = typeof v === 'number' ? v : parseFloat(String(v ?? '')); return Number.isFinite(n) ? n : 0 }
export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100
const DAY = 86400000

export function dealProbability(d: Pick<DealRow, 'probability' | 'status' | 'stage_id'>, stages: Map<string, StageRow>): number {
  if (d.status === 'won') return 100
  if (d.status === 'lost') return 0
  if (d.probability !== null && d.probability !== undefined) return Math.max(0, Math.min(100, d.probability))
  return Math.max(0, Math.min(100, stages.get(d.stage_id)?.probability ?? 0))
}

/* ── Pipeline value & weighted forecast ───────────────────────────────────── */

export interface StageValue { stage_id: string; name: string; color: string | null; position: number; count: number; value: number; weighted: number }
export interface PipelineSummary {
  open_count: number; open_value: number; weighted_value: number; unconverted: number
  by_stage: StageValue[]
  /** Expected close month (YYYY-MM-01) → open value / weighted value; 'none' = no date set. */
  forecast: { month: string; value: number; weighted: number; count: number }[]
}

export function pipelineSummary(deals: DealRow[], stages: StageRow[], conv: Converter, today: string, months = 6): PipelineSummary {
  const sm = new Map(stages.map(s => [s.id, s]))
  const by = new Map<string, StageValue>()
  for (const s of stages) by.set(s.id, { stage_id: s.id, name: s.name, color: s.color || null, position: s.position, count: 0, value: 0, weighted: 0 })
  const firstMonth = `${today.slice(0, 7)}-01`
  const fc = new Map<string, { value: number; weighted: number; count: number }>()
  const monthKeys: string[] = []
  for (let i = 0, [y, m] = firstMonth.split('-').map(Number); i < months; i++) {
    monthKeys.push(`${y}-${String(m).padStart(2, '0')}-01`)
    m++; if (m > 12) { m = 1; y++ }
  }
  for (const k of [...monthKeys, 'overdue', 'later', 'none']) fc.set(k, { value: 0, weighted: 0, count: 0 })
  let count = 0, value = 0, weighted = 0, unconverted = 0
  for (const d of deals) {
    if (d.status !== 'open') continue
    count++
    const v = conv(num(d.value), d.currency)
    const st = by.get(d.stage_id)
    if (st) st.count++
    if (v === null) { unconverted++; continue }
    const w = v * dealProbability(d, sm) / 100
    value += v; weighted += w
    if (st) { st.value += v; st.weighted += w }
    const key = !d.expected_close_date ? 'none'
      : d.expected_close_date < today ? 'overdue'
        : fc.has(`${d.expected_close_date.slice(0, 7)}-01`) ? `${d.expected_close_date.slice(0, 7)}-01` : 'later'
    const f = fc.get(key)!
    f.value += v; f.weighted += w; f.count++
  }
  return {
    open_count: count, open_value: round2(value), weighted_value: round2(weighted), unconverted,
    by_stage: Array.from(by.values()).sort((a, b) => a.position - b.position).map(s => ({ ...s, value: round2(s.value), weighted: round2(s.weighted) })),
    forecast: Array.from(fc.entries()).map(([month, f]) => ({ month, value: round2(f.value), weighted: round2(f.weighted), count: f.count })),
  }
}

/* ── Win rate, deal size, cycle, lost reasons ─────────────────────────────── */

export interface WinSummary {
  won: number; lost: number; win_rate: number | null
  won_value: number; lost_value: number; avg_deal: number | null; avg_cycle_days: number | null
  unconverted: number
  lost_reasons: { reason: string; count: number; value: number }[]
}

const inRange = (iso: string | null | undefined, fromIso: string, toIso: string) => !!iso && iso >= fromIso && iso < toIso

/** Deals closed (won / lost) in [fromIso, toIso). Lost reasons are grouped case-insensitively. */
export function winSummary(deals: DealRow[], conv: Converter, fromIso: string, toIso: string): WinSummary {
  let won = 0, lost = 0, wonValue = 0, lostValue = 0, cycleSum = 0, cycleN = 0, wonConverted = 0, unconverted = 0
  const reasons = new Map<string, { labels: Map<string, number>; count: number; value: number }>()
  for (const d of deals) {
    if (d.status === 'open' || !inRange(d.closed_at, fromIso, toIso)) continue
    const v = conv(num(d.value), d.currency)
    if (v === null) unconverted++
    if (d.status === 'won') {
      won++
      if (v !== null) { wonValue += v; wonConverted++ }
      const days = (Date.parse(d.closed_at!) - Date.parse(d.created_at)) / DAY
      if (Number.isFinite(days) && days >= 0) { cycleSum += days; cycleN++ }
    } else {
      lost++
      if (v !== null) lostValue += v
      const label = (d.lost_reason || '').trim().replace(/\s+/g, ' ')
      const key = label.toLowerCase() || '__none__'
      const r = reasons.get(key) || { labels: new Map(), count: 0, value: 0 }
      r.count++; r.value += v ?? 0
      r.labels.set(label, (r.labels.get(label) || 0) + 1)
      reasons.set(key, r)
    }
  }
  const lost_reasons = Array.from(reasons.entries()).map(([key, r]) => ({
    reason: key === '__none__' ? '' : Array.from(r.labels.entries()).sort((a, b) => b[1] - a[1])[0][0],
    count: r.count, value: round2(r.value),
  })).sort((a, b) => b.count - a.count || b.value - a.value)
  return {
    won, lost, win_rate: won + lost ? Math.round((won / (won + lost)) * 1000) / 10 : null,
    won_value: round2(wonValue), lost_value: round2(lostValue),
    avg_deal: wonConverted ? round2(wonValue / wonConverted) : null,
    avg_cycle_days: cycleN ? Math.round((cycleSum / cycleN) * 10) / 10 : null,
    unconverted, lost_reasons,
  }
}

/* ── Stage history: conversion funnel and velocity ────────────────────────── */

interface Interval { stage_id: string; start: number; end: number | null }

/** The stages a deal went through, in order, from its stage_changed activities. */
export function dealIntervals(d: DealRow, changes: StageChange[]): Interval[] {
  const ch = changes.filter(c => c.deal_id === d.id && c.data && c.data.to).sort((a, b) => a.created_at.localeCompare(b.created_at))
  const out: Interval[] = []
  let stage = ch.length && ch[0].data?.from ? String(ch[0].data.from) : d.stage_id
  let start = Date.parse(d.created_at)
  for (const c of ch) {
    const at = Date.parse(c.created_at)
    out.push({ stage_id: stage, start, end: at })
    stage = String(c.data!.to)
    start = at
  }
  out.push({ stage_id: stage, start, end: d.status !== 'open' && d.closed_at ? Date.parse(d.closed_at) : null })
  return out
}

export interface FunnelStep { stage_id: string; name: string; color: string | null; reached: number; conversion: number | null }
export interface Funnel { pipeline_id: string; steps: FunnelStep[]; won: number; lost: number; total: number; win_conversion: number | null }

/**
 * Stage conversion for deals created in [fromIso, toIso) of one pipeline:
 * "reached" counts deals that got to the stage or any later one (won deals
 * reached every stage); conversion = reached(next) / reached(this).
 */
export function stageFunnel(pipelineId: string, deals: DealRow[], stages: StageRow[], changes: StageChange[], fromIso: string, toIso: string): Funnel {
  const ordered = stages.filter(s => s.pipeline_id === pipelineId).sort((a, b) => a.position - b.position)
  const pos = new Map(ordered.map((s, i) => [s.id, i]))
  const reached = ordered.map(() => 0)
  let won = 0, lost = 0, total = 0
  const byDeal = groupChanges(changes)
  for (const d of deals) {
    if (d.pipeline_id !== pipelineId || !inRange(d.created_at, fromIso, toIso)) continue
    total++
    let maxPos = -1
    for (const iv of dealIntervals(d, byDeal.get(d.id) || [])) maxPos = Math.max(maxPos, pos.get(iv.stage_id) ?? -1)
    if (d.status === 'won') { won++; maxPos = ordered.length - 1 }
    if (d.status === 'lost') lost++
    for (let i = 0; i <= maxPos; i++) reached[i]++
  }
  const steps = ordered.map((s, i) => ({
    stage_id: s.id, name: s.name, color: s.color || null, reached: reached[i],
    conversion: i + 1 < ordered.length ? (reached[i] ? Math.round((reached[i + 1] / reached[i]) * 1000) / 10 : null)
      : (reached[i] ? Math.round((won / reached[i]) * 1000) / 10 : null),
  }))
  return { pipeline_id: pipelineId, steps, won, lost, total, win_conversion: total ? Math.round((won / total) * 1000) / 10 : null }
}

function groupChanges(changes: StageChange[]): Map<string, StageChange[]> {
  const m = new Map<string, StageChange[]>()
  for (const c of changes) { const a = m.get(c.deal_id); if (a) a.push(c); else m.set(c.deal_id, [c]) }
  return m
}

export interface StageVelocity { stage_id: string; name: string; color: string | null; avg_days: number | null; median_days: number | null; samples: number; open_now: number; open_avg_age_days: number | null }

/**
 * Average days a deal spends in each stage: every time a deal LEFT a stage
 * inside [fromIso, toIso) is one sample. Deals still in the stage are shown
 * apart (how long they have been waiting so far).
 */
export function stageVelocity(deals: DealRow[], stages: StageRow[], changes: StageChange[], fromIso: string, toIso: string, nowMs: number): StageVelocity[] {
  const samples = new Map<string, number[]>()
  const ages = new Map<string, number[]>()
  const byDeal = groupChanges(changes)
  const from = Date.parse(fromIso), to = Date.parse(toIso)
  for (const d of deals) {
    for (const iv of dealIntervals(d, byDeal.get(d.id) || [])) {
      if (iv.end === null) {
        if (d.status === 'open') { const a = ages.get(iv.stage_id) || []; a.push((nowMs - iv.start) / DAY); ages.set(iv.stage_id, a) }
        continue
      }
      if (iv.end < from || iv.end >= to) continue
      const s = samples.get(iv.stage_id) || []
      s.push(Math.max(0, (iv.end - iv.start) / DAY))
      samples.set(iv.stage_id, s)
    }
  }
  const r1 = (n: number) => Math.round(n * 10) / 10
  return [...stages].sort((a, b) => a.pipeline_id.localeCompare(b.pipeline_id) || a.position - b.position).map(s => {
    const xs = (samples.get(s.id) || []).sort((a, b) => a - b)
    const ag = ages.get(s.id) || []
    return {
      stage_id: s.id, name: s.name, color: s.color || null, samples: xs.length,
      avg_days: xs.length ? r1(xs.reduce((a, b) => a + b, 0) / xs.length) : null,
      median_days: xs.length ? r1(xs.length % 2 ? xs[(xs.length - 1) / 2] : (xs[xs.length / 2 - 1] + xs[xs.length / 2]) / 2) : null,
      open_now: ag.length, open_avg_age_days: ag.length ? r1(ag.reduce((a, b) => a + b, 0) / ag.length) : null,
    }
  })
}

/* ── Revenue breakdowns ───────────────────────────────────────────────────── */

export interface Breakdown { key: string; count: number; value: number }

/** Won deals closed in the range, grouped by `keyOf` (null keys → ''). */
export function revenueBy(deals: DealRow[], conv: Converter, fromIso: string, toIso: string, keyOf: (d: DealRow) => string | null): Breakdown[] {
  const m = new Map<string, Breakdown>()
  for (const d of deals) {
    if (d.status !== 'won' || !inRange(d.closed_at, fromIso, toIso)) continue
    const v = conv(num(d.value), d.currency)
    const k = keyOf(d) || ''
    const b = m.get(k) || { key: k, count: 0, value: 0 }
    b.count++; b.value += v ?? 0
    m.set(k, b)
  }
  return Array.from(m.values()).map(b => ({ ...b, value: round2(b.value) })).sort((a, b) => b.value - a.value || b.count - a.count)
}

/** Won value and deal count per time bucket; `dayOf` turns an instant into a local day. */
export function revenueSeries(deals: DealRow[], conv: Converter, range: DayRange, g: Granularity, dayOf: (iso: string) => string, fromIso: string, toIso: string): { bucket: string; value: number; won: number; created: number }[] {
  const keys = bucketsFor(range, g)
  const m = new Map(keys.map(k => [k, { bucket: k, value: 0, won: 0, created: 0 }]))
  for (const d of deals) {
    if (inRange(d.created_at, fromIso, toIso)) { const b = m.get(bucketOf(dayOf(d.created_at), g)); if (b) b.created++ }
    if (d.status !== 'won' || !inRange(d.closed_at, fromIso, toIso)) continue
    const b = m.get(bucketOf(dayOf(d.closed_at!), g))
    if (!b) continue
    b.won++; b.value += conv(num(d.value), d.currency) ?? 0
  }
  return keys.map(k => { const b = m.get(k)!; return { ...b, value: round2(b.value) } })
}

/** Normalised deal source label (deal.source, else the contact's first-touch channel). */
export function sourceKey(dealSource: string | null | undefined, firstTouch?: string | null): string {
  const s = String(dealSource || '').trim().toLowerCase()
  if (s && s !== 'manual') return s.slice(0, 40)
  if (firstTouch) return firstTouch
  return s || 'manual'
}
