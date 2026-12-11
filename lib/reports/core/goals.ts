// Sales goals (#43): periods, progress and pace. Pure.
import { addDays, daysBetween, isDay, weekStart } from './dates'

export type GoalMetric = 'revenue' | 'deals_won' | 'messages_sent' | 'conversations' | 'new_leads'
export type GoalPeriod = 'week' | 'month' | 'quarter' | 'year' | 'custom'
export const GOAL_METRICS: readonly GoalMetric[] = ['revenue', 'deals_won', 'new_leads', 'messages_sent', 'conversations']
export const GOAL_PERIODS: readonly GoalPeriod[] = ['week', 'month', 'quarter', 'year', 'custom']

/** Bounds of the week / month / quarter / year that contains `day`. */
export function periodBounds(period: Exclude<GoalPeriod, 'custom'>, day: string): { start: string; end: string } {
  const [y, m] = day.split('-').map(Number)
  const lastOf = (yy: number, mm: number) => `${yy}-${String(mm).padStart(2, '0')}-${String(new Date(Date.UTC(yy, mm, 0)).getUTCDate()).padStart(2, '0')}`
  if (period === 'week') { const s = weekStart(day); return { start: s, end: addDays(s, 6) } }
  if (period === 'month') return { start: `${day.slice(0, 7)}-01`, end: lastOf(y, m) }
  if (period === 'quarter') { const q0 = Math.floor((m - 1) / 3) * 3 + 1; return { start: `${y}-${String(q0).padStart(2, '0')}-01`, end: lastOf(y, q0 + 2) } }
  return { start: `${y}-01-01`, end: `${y}-12-31` }
}

export interface GoalInput { scope?: unknown; member_id?: unknown; metric?: unknown; period?: unknown; period_start?: unknown; period_end?: unknown; target?: unknown; name?: unknown }
export interface CleanGoal { scope: 'member' | 'team'; member_id: string | null; metric: GoalMetric; period: GoalPeriod; period_start: string; period_end: string; target: number; name: string | null }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function sanitizeGoal(b: GoalInput, today: string): { ok: true; goal: CleanGoal } | { ok: false; error: string } {
  const scope = b.scope === 'team' ? 'team' : b.scope === 'member' ? 'member' : null
  if (!scope) return { ok: false, error: 'invalid_scope' }
  const member_id = scope === 'member' ? (typeof b.member_id === 'string' && UUID.test(b.member_id) ? b.member_id : null) : null
  if (scope === 'member' && !member_id) return { ok: false, error: 'invalid_member' }
  if (!(GOAL_METRICS as readonly unknown[]).includes(b.metric)) return { ok: false, error: 'invalid_metric' }
  if (!(GOAL_PERIODS as readonly unknown[]).includes(b.period)) return { ok: false, error: 'invalid_period' }
  const period = b.period as GoalPeriod
  let start: string, end: string
  if (period === 'custom') {
    if (!isDay(b.period_start) || !isDay(b.period_end) || b.period_end < b.period_start) return { ok: false, error: 'invalid_dates' }
    if (daysBetween(b.period_start, b.period_end) > 366) return { ok: false, error: 'invalid_dates' }
    start = b.period_start; end = b.period_end
  } else {
    ;({ start, end } = periodBounds(period, isDay(b.period_start) ? b.period_start : today))
  }
  const target = Number(b.target)
  if (!Number.isFinite(target) || target <= 0 || target > 1e12) return { ok: false, error: 'invalid_target' }
  const name = typeof b.name === 'string' && b.name.trim() ? b.name.trim().slice(0, 80) : null
  return { ok: true, goal: { scope, member_id, metric: b.metric as GoalMetric, period, period_start: start, period_end: end, target: Math.round(target * 100) / 100, name } }
}

export type Pace = 'done' | 'ahead' | 'on_track' | 'behind' | 'missed' | 'upcoming'
export interface Progress { actual: number; target: number; pct: number; expected_pct: number; projected: number; pace: Pace; days_left: number }

/**
 * Progress against the share of the period already elapsed (today counts as
 * elapsed). "on_track" = within 10 points of the expected share.
 */
export function goalProgress(actual: number, target: number, start: string, end: string, today: string): Progress {
  const total = daysBetween(start, end) + 1
  const elapsed = today < start ? 0 : today > end ? total : daysBetween(start, today) + 1
  const pct = target > 0 ? Math.round((actual / target) * 1000) / 10 : 0
  const expected = Math.round((elapsed / total) * 1000) / 10
  const projected = elapsed > 0 ? Math.round((actual / elapsed) * total * 100) / 100 : 0
  let pace: Pace
  if (actual >= target) pace = 'done'
  else if (today < start) pace = 'upcoming'
  else if (today > end) pace = 'missed'
  else if (pct >= expected + 10) pace = 'ahead'
  else if (pct >= expected - 10) pace = 'on_track'
  else pace = 'behind'
  return { actual, target, pct, expected_pct: expected, projected, pace, days_left: today > end ? 0 : daysBetween(today < start ? start : today, end) + 1 }
}

/** Dense ranking (ties share a place) on a value, highest first. */
export function rank<T>(rows: T[], value: (r: T) => number): (T & { rank: number })[] {
  const sorted = [...rows].sort((a, b) => value(b) - value(a))
  let last: number | null = null, place = 0
  return sorted.map((r, i) => {
    const v = value(r)
    if (last === null || v !== last) { place = i + 1; last = v }
    return { ...r, rank: place }
  })
}
