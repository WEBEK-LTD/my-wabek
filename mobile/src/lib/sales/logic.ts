// Pure helpers of the sales / automation / insights / journeys screens (track M2).
// No React Native imports: unit-tested with node:test (tests/mobile-sales).
import { latinDigits } from '../digits'

/** Range presets the reports API accepts (lib/reports/core/dates.ts). */
export const REPORT_PRESETS = ['7d', '30d', '90d', 'mtd', 'qtd', 'ytd'] as const
export type ReportPreset = (typeof REPORT_PRESETS)[number]

/** Largest value of a list (at least 1, so bars never divide by zero). */
export const maxOf = (xs: number[]): number => Math.max(1, ...xs.map(x => (Number.isFinite(x) ? x : 0)))

/** Share of `v` in `max` as 0–100. */
export const pctOf = (v: number, max: number): number => (max > 0 && Number.isFinite(v) ? Math.max(0, Math.min(100, (v / max) * 100)) : 0)

/** Columns of a time series squeezed to at most `n` buckets (sums neighbours). */
export function squeeze(points: { bucket: string; value: number }[], n = 12): { bucket: string; value: number }[] {
  if (points.length <= n) return points
  const size = Math.ceil(points.length / n)
  const out: { bucket: string; value: number }[] = []
  for (let i = 0; i < points.length; i += size) {
    const slice = points.slice(i, i + size)
    out.push({ bucket: slice[0].bucket, value: slice.reduce((s, p) => s + (Number(p.value) || 0), 0) })
  }
  return out
}

/** Goal pace → tone of the progress bar. */
export function paceTone(pace: string): 'success' | 'warning' | 'danger' | 'brand' | 'neutral' {
  if (pace === 'done' || pace === 'ahead') return 'success'
  if (pace === 'on_track') return 'brand'
  if (pace === 'behind') return 'warning'
  if (pace === 'missed') return 'danger'
  return 'neutral'
}

// ── Journeys: graph → ordered steps for a read-only vertical map ─────────────

export interface JNode { id: string; type: string; config?: Record<string, unknown> | null; label?: string | null }
export interface JEdge { source: string; target: string; label?: string | null; sourceHandle?: string | null; handle?: string | null; branch?: string | null }
export interface JStep { id: string; type: string; depth: number; branch: string | null; node: JNode }

/**
 * Walks the journey graph from its trigger (or the first node nobody points at) breadth-first,
 * so every node appears once, in reading order, with its branch label (yes / no / A / B…).
 */
export function journeySteps(nodes: JNode[], edges: JEdge[]): JStep[] {
  if (!nodes.length) return []
  const byId = new Map(nodes.map(n => [n.id, n]))
  const out = new Map<string, JEdge[]>()
  const incoming = new Set<string>()
  for (const e of edges) {
    if (!byId.has(e.source) || !byId.has(e.target)) continue
    out.set(e.source, [...(out.get(e.source) || []), e])
    incoming.add(e.target)
  }
  const start = nodes.find(n => /trigger|entry|start/i.test(n.type)) || nodes.find(n => !incoming.has(n.id)) || nodes[0]
  const seen = new Set<string>([start.id])
  const queue: JStep[] = [{ id: start.id, type: start.type, depth: 0, branch: null, node: start }]
  const steps: JStep[] = []
  while (queue.length) {
    const s = queue.shift()!
    steps.push(s)
    const next = out.get(s.id) || []
    for (const e of next) {
      if (seen.has(e.target)) continue
      seen.add(e.target)
      const n = byId.get(e.target)!
      const branch = next.length > 1 ? String(e.label || e.branch || e.sourceHandle || e.handle || '') || null : null
      queue.push({ id: n.id, type: n.type, depth: s.depth + 1, branch, node: n })
    }
  }
  // Nodes not reachable from the start (drafts) go last.
  for (const n of nodes) if (!seen.has(n.id)) steps.push({ id: n.id, type: n.type, depth: 0, branch: null, node: n })
  return steps
}

// ── Branches: open now from weekly hours ─────────────────────────────────────

export type Hours = Partial<Record<'sun' | 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat', { open: string; close: string }[]>>
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const

/** Weekday + "HH:MM" of `at` in an IANA time zone (falls back to the phone's zone). */
export function localDayTime(at: Date, tz?: string | null): { day: (typeof DAYS)[number]; hm: string } {
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz || undefined, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(at)
    const wd = (parts.find(p => p.type === 'weekday')?.value || '').toLowerCase().slice(0, 3)
    const h = parts.find(p => p.type === 'hour')?.value || '00'
    const m = parts.find(p => p.type === 'minute')?.value || '00'
    const day = (DAYS as readonly string[]).includes(wd) ? (wd as (typeof DAYS)[number]) : DAYS[at.getDay()]
    return { day, hm: `${h === '24' ? '00' : h}:${m}` }
  } catch {
    return { day: DAYS[at.getDay()], hm: `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}` }
  }
}

/** true / false from the weekly hours; null when the branch has no hours set. */
export function isOpenNow(hours: Hours | null | undefined, tz: string | null | undefined, at = new Date()): boolean | null {
  if (!hours || typeof hours !== 'object' || !Object.keys(hours).length) return null
  const { day, hm } = localDayTime(at, tz)
  return (hours[day] || []).some(r => r && r.open <= hm && hm < r.close)
}

// ── Custom objects: form values ⇄ record payload ─────────────────────────────
// Field types (lib/crm-objects): text | number | date | select | currency | file. Values are stored as strings.

export interface ObjField { key: string; label: string; type: string; required?: boolean; options?: string[] | null; currency?: string | null }

/** Text shown for a stored value. */
export function displayValue(f: ObjField, v: unknown): string {
  if (v === null || v === undefined || v === '') return ''
  const s = String(v)
  if (f.type === 'currency' && f.currency) return `${s} ${f.currency}`
  return s
}

/** Form strings → record values ('' → null removes the value); `invalid` lists keys that fail the field type. */
export function toRecordValues(fields: ObjField[], form: Record<string, string>): { values: Record<string, string | null>; invalid: string[] } {
  const values: Record<string, string | null> = {}
  const invalid: string[] = []
  for (const f of fields) {
    const raw = (form[f.key] ?? '').trim()
    const s = ['number', 'currency', 'date'].includes(f.type) ? latinDigits(raw) : raw
    if (!s) { if (f.required) invalid.push(f.key); values[f.key] = null; continue }
    if (f.type === 'number' || f.type === 'currency') {
      const n = Number(s.replace(/[,\u066c]/g, '').replace('\u066b', '.'))
      if (!Number.isFinite(n)) { invalid.push(f.key); continue }
      values[f.key] = String(n)
      continue
    }
    if (f.type === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(s)) { invalid.push(f.key); continue }
    if (f.type === 'select' && f.options?.length && !f.options.includes(s)) { invalid.push(f.key); continue }
    if (f.type === 'file' && !/^https:\/\//i.test(s)) { invalid.push(f.key); continue }
    values[f.key] = s
  }
  return { values, invalid }
}

/** Stored values → form strings. */
export function toForm(fields: ObjField[], values: Record<string, unknown> | null | undefined): Record<string, string> {
  const out: Record<string, string> = {}
  for (const f of fields) { const v = values?.[f.key]; out[f.key] = v === null || v === undefined ? '' : String(v) }
  return out
}
