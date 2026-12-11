// Date ranges, comparison periods and time buckets for the reports. Pure.
// Days are YYYY-MM-DD in the account's time zone; instants are ISO strings.

export type Granularity = 'day' | 'week' | 'month'
export type CompareMode = 'none' | 'previous' | 'year'
export interface DayRange { from: string; to: string }

const DAY = 86400000
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/

export const isDay = (v: unknown): v is string => typeof v === 'string' && DAY_RE.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`))
const dayMs = (d: string) => Date.parse(`${d}T00:00:00Z`)
const fromMs = (ms: number) => new Date(ms).toISOString().slice(0, 10)
export const addDays = (d: string, n: number) => fromMs(dayMs(d) + n * DAY)
export const daysBetween = (a: string, b: string) => Math.round((dayMs(b) - dayMs(a)) / DAY)

/** Valid IANA zone or UTC. */
export function safeTz(tz: unknown): string {
  if (typeof tz !== 'string' || !tz) return 'UTC'
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return tz } catch { return 'UTC' }
}

/** Calendar parts of an instant in a time zone. */
export function zonedParts(at: Date | number | string, tz: string): { day: string; hour: number; weekday: number } {
  const d = new Date(at)
  const f = new Intl.DateTimeFormat('en-US', { timeZone: safeTz(tz), year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23', weekday: 'short' })
  const p = Object.fromEntries(f.formatToParts(d).map(x => [x.type, x.value]))
  const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(String(p.weekday))
  return { day: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) % 24, weekday }
}

/** Local day of an instant. */
export const localDay = (at: Date | number | string, tz: string) => zonedParts(at, tz).day

/** Offset of `tz` from UTC at `atMs`, in ms (positive east of UTC). */
function tzOffset(atMs: number, tz: string): number {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: safeTz(tz), year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
  const p = Object.fromEntries(f.formatToParts(new Date(atMs)).map(x => [x.type, x.value]))
  const asUtc = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour) % 24, Number(p.minute), Number(p.second))
  return asUtc - Math.floor(atMs / 1000) * 1000
}

/** UTC instant (ISO) of local midnight at the start of `day` in `tz`. */
export function startOfDayUtc(day: string, tz: string): string {
  const guess = dayMs(day)
  const off1 = tzOffset(guess, tz)
  const off2 = tzOffset(guess - off1, tz)
  return new Date(guess - off2).toISOString()
}

/** [fromIso, toIsoExclusive) for a day range in `tz`. */
export function rangeBounds(r: DayRange, tz: string): { fromIso: string; toIso: string } {
  return { fromIso: startOfDayUtc(r.from, tz), toIso: startOfDayUtc(addDays(r.to, 1), tz) }
}

/** Query → range (default: the last 30 days ending `today`). Swapped bounds are fixed; at most `maxDays`. */
export function parseRange(q: { from?: unknown; to?: unknown }, today: string, maxDays = 731): DayRange {
  let to = isDay(q.to) ? q.to : today
  let from = isDay(q.from) ? q.from : addDays(to, -29)
  if (from > to) [from, to] = [to, from]
  if (daysBetween(from, to) > maxDays - 1) from = addDays(to, -(maxDays - 1))
  return { from, to }
}

/** Period to compare with: the same length right before, or the same dates a year earlier. */
export function compareRange(r: DayRange, mode: CompareMode): DayRange | null {
  if (mode === 'none') return null
  if (mode === 'year') {
    const shift = (d: string) => {
      const [y, m, dd] = d.split('-').map(Number)
      const last = new Date(Date.UTC(y - 1, m, 0)).getUTCDate()
      return `${y - 1}-${String(m).padStart(2, '0')}-${String(Math.min(dd, last)).padStart(2, '0')}`
    }
    return { from: shift(r.from), to: shift(r.to) }
  }
  const len = daysBetween(r.from, r.to) + 1
  return { from: addDays(r.from, -len), to: addDays(r.from, -1) }
}

/** Automatic bucket size for a range length. */
export function autoGranularity(r: DayRange): Granularity {
  const n = daysBetween(r.from, r.to) + 1
  return n <= 45 ? 'day' : n <= 200 ? 'week' : 'month'
}

/** Monday of the ISO week of `day`. */
export function weekStart(day: string): string {
  const wd = new Date(dayMs(day)).getUTCDay() // 0 = Sunday
  return addDays(day, -((wd + 6) % 7))
}

export const bucketOf = (day: string, g: Granularity): string =>
  g === 'day' ? day : g === 'week' ? weekStart(day) : `${day.slice(0, 7)}-01`

/** Every bucket key in the range, in order. */
export function bucketsFor(r: DayRange, g: Granularity): string[] {
  const out: string[] = []
  let cur = bucketOf(r.from, g)
  const end = bucketOf(r.to, g)
  for (let i = 0; cur <= end && i < 1000; i++) {
    out.push(cur)
    if (g === 'day') cur = addDays(cur, 1)
    else if (g === 'week') cur = addDays(cur, 7)
    else {
      const [y, m] = cur.split('-').map(Number)
      cur = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`
    }
  }
  return out
}

/** Named presets used by the filters and dashboard widgets. */
export type RangePreset = '7d' | '30d' | '90d' | 'mtd' | 'qtd' | 'ytd' | 'last_month' | '12m'
export const RANGE_PRESETS: readonly RangePreset[] = ['7d', '30d', '90d', 'mtd', 'last_month', 'qtd', 'ytd', '12m']

export function presetRange(p: RangePreset, today: string): DayRange {
  const [y, m] = today.split('-').map(Number)
  switch (p) {
    case '7d': return { from: addDays(today, -6), to: today }
    case '90d': return { from: addDays(today, -89), to: today }
    case 'mtd': return { from: `${today.slice(0, 7)}-01`, to: today }
    case 'last_month': {
      const first = m === 1 ? `${y - 1}-12-01` : `${y}-${String(m - 1).padStart(2, '0')}-01`
      return { from: first, to: addDays(`${today.slice(0, 7)}-01`, -1) }
    }
    case 'qtd': return { from: `${y}-${String(Math.floor((m - 1) / 3) * 3 + 1).padStart(2, '0')}-01`, to: today }
    case 'ytd': return { from: `${y}-01-01`, to: today }
    case '12m': return { from: addDays(today, -364), to: today }
    default: return { from: addDays(today, -29), to: today }
  }
}

/** Percent change (rounded to 0.1); null when there is nothing to compare with. */
export function pctChange(cur: number, prev: number | null | undefined): number | null {
  if (prev === null || prev === undefined || !Number.isFinite(prev) || prev === 0) return null
  return Math.round(((cur - prev) / Math.abs(prev)) * 1000) / 10
}
