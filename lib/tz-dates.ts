// Calendar boundaries in a user's time zone (users.timezone, default UTC).
// Pure helpers, safe in the browser and on the server.

export function validTimeZone(tz: unknown): tz is string {
  if (typeof tz !== 'string' || !tz || tz.length > 64) return false
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true } catch { return false }
}

const safeTz = (tz?: string | null) => (validTimeZone(tz) ? tz : 'UTC')

function parts(utcMs: number, timeZone: string) {
  const p = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(utcMs))
  const get = (t: string) => Number(p.find(x => x.type === t)?.value || 0)
  return { y: get('year'), m: get('month'), d: get('day'), h: get('hour') % 24, mi: get('minute'), s: get('second') }
}

function offsetMs(utcMs: number, timeZone: string): number {
  const p = parts(utcMs, timeZone)
  return Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s) - utcMs
}

/** UTC instant of a wall-clock time in `tz` (month/day may overflow, like Date.UTC). */
export function zonedWallToUtc(y: number, month1: number, d: number, tz?: string | null, h = 0, mi = 0): Date {
  const zone = safeTz(tz)
  const wall = Date.UTC(y, month1 - 1, d, h, mi, 0)
  if (zone === 'UTC') return new Date(wall)
  let utc = wall - offsetMs(wall, zone)
  utc = wall - offsetMs(utc, zone) // second pass handles DST edges
  return new Date(utc)
}

/** Start of the month containing `now` in `tz`; `monthsBack` = 1 → the previous month. */
export function monthStartInTz(now: Date, tz?: string | null, monthsBack = 0): Date {
  const p = parts(now.getTime(), safeTz(tz))
  return zonedWallToUtc(p.y, p.m - monthsBack, 1, tz)
}

/** Start of the day containing `now` in `tz`, `daysBack` days earlier. */
export function dayStartInTz(now: Date, tz?: string | null, daysBack = 0): Date {
  const p = parts(now.getTime(), safeTz(tz))
  return zonedWallToUtc(p.y, p.m, p.d - daysBack, tz)
}

/** "YYYY-MM-DD" of an instant in `tz`. */
export function dayKeyInTz(value: Date | string | number, tz?: string | null): string {
  const p = parts(new Date(value).getTime(), safeTz(tz))
  return `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`
}

/**
 * Month-over-month windows that compare the SAME elapsed part of each month:
 * this month [start, now) vs. last month [prevStart, prevStart + elapsed),
 * capped at the end of last month.
 */
export function monthToDateWindows(now: Date, tz?: string | null) {
  const start = monthStartInTz(now, tz)
  const prevStart = monthStartInTz(now, tz, 1)
  const elapsed = now.getTime() - start.getTime()
  const prevEnd = new Date(Math.min(prevStart.getTime() + elapsed, start.getTime()))
  return { start, prevStart, prevEnd }
}
