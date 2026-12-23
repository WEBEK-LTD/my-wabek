// Warm-up plan for new numbers: a daily send cap that grows over N days. Pure.

export type WarmupCurve = 'linear' | 'exponential'

export interface WarmupPlan {
  start_date: string   // YYYY-MM-DD (owner's time zone)
  days: number         // length of the plan, 3–60
  start_cap: number    // cap on day 1
  target_cap: number   // cap on the last day
  curve: WarmupCurve
  status: 'active' | 'completed' | 'skipped' | 'paused'
}

export const WARMUP_DEFAULTS = { days: 14, start_cap: 50, target_cap: 1000, curve: 'exponential' as WarmupCurve }

export function validateWarmup(p: Partial<WarmupPlan>): string | null {
  const days = Number(p.days), a = Number(p.start_cap), b = Number(p.target_cap)
  if (!Number.isInteger(days) || days < 3 || days > 60) return 'days'
  if (!Number.isInteger(a) || a < 1 || a > 100000) return 'start_cap'
  if (!Number.isInteger(b) || b < a || b > 1000000) return 'target_cap'
  if (p.curve && p.curve !== 'linear' && p.curve !== 'exponential') return 'curve'
  if (p.start_date && !/^\d{4}-\d{2}-\d{2}$/.test(p.start_date)) return 'start_date'
  return null
}

/** Cap for plan day `day` (1-based). Rounded to a friendly number. */
export function capForDay(p: Pick<WarmupPlan, 'days' | 'start_cap' | 'target_cap' | 'curve'>, day: number): number {
  const n = Math.max(1, p.days)
  const d = Math.min(Math.max(1, Math.floor(day)), n)
  if (n === 1 || d === n) return p.target_cap
  if (d === 1) return p.start_cap
  const f = (d - 1) / (n - 1)
  const raw = p.curve === 'linear'
    ? p.start_cap + (p.target_cap - p.start_cap) * f
    : p.start_cap * Math.pow(p.target_cap / p.start_cap, f)
  const step = raw >= 1000 ? 50 : raw >= 200 ? 10 : 5
  return Math.max(p.start_cap, Math.min(p.target_cap, Math.round(raw / step) * step))
}

export function schedule(p: Pick<WarmupPlan, 'days' | 'start_cap' | 'target_cap' | 'curve'>): number[] {
  return Array.from({ length: Math.max(1, p.days) }, (_, i) => capForDay(p, i + 1))
}

/** Plan day for `todayKey` (YYYY-MM-DD), 1-based; 0 = not started yet; > days = finished. */
export function planDay(startKey: string, todayKey: string): number {
  const a = Date.parse(`${startKey}T00:00:00Z`), b = Date.parse(`${todayKey}T00:00:00Z`)
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0
  return Math.floor((b - a) / 86400000) + 1
}

/**
 * Today's cap. null = no cap (no plan, skipped, completed, finished).
 * Before the start date the day-1 cap applies (a plan never allows more early).
 */
export function capToday(p: WarmupPlan | null | undefined, todayKey: string): { cap: number | null; day: number } {
  if (!p || p.status !== 'active') return { cap: null, day: 0 }
  const day = planDay(p.start_date, todayKey)
  if (day > p.days) return { cap: null, day }
  return { cap: capForDay(p, Math.max(1, day)), day: Math.max(0, day) }
}

/** The status as it is today: an active plan whose days are over is completed. */
export function warmupStatus(p: Pick<WarmupPlan, 'status' | 'start_date' | 'days'>, todayKey: string): WarmupPlan['status'] {
  return p.status === 'active' && planDay(p.start_date, todayKey) > p.days ? 'completed' : p.status
}
