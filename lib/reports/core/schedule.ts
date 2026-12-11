// When a weekly report / morning brief is due for one subscription. Pure.
import { addDays, safeTz, weekStart, zonedParts } from './dates'

export interface SubSchedule { kind: 'weekly' | 'brief'; enabled: boolean; day_of_week: number; hour: number; timezone: string | null; last_period_key: string | null }

/**
 * Due at or after the chosen local hour on the chosen day (weekly) / every day
 * (brief), once per period. A run missed by the scheduler is caught up later
 * the same day, never the next day.
 *   weekly → period key = Monday of the week being reported (the previous full week)
 *   brief  → period key = the local date
 */
export function dueNow(s: SubSchedule, now: Date, fallbackTz = 'UTC'): { due: boolean; periodKey: string; localDay: string } {
  const tz = safeTz(s.timezone || fallbackTz)
  const p = zonedParts(now, tz)
  if (s.kind === 'brief') {
    const due = s.enabled && p.hour >= s.hour && s.last_period_key !== p.day
    return { due, periodKey: p.day, localDay: p.day }
  }
  const lastWeek = addDays(weekStart(p.day), -7)
  const due = s.enabled && p.weekday === s.day_of_week && p.hour >= s.hour && s.last_period_key !== lastWeek
  return { due, periodKey: lastWeek, localDay: p.day }
}

/** The 7 days a weekly report covers: Monday → Sunday before `localDay`'s week. */
export function weeklyPeriod(localDay: string): { from: string; to: string } {
  const from = addDays(weekStart(localDay), -7)
  return { from, to: addDays(from, 6) }
}
