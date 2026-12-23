// Dates for installments, recurring orders and reminders. Dates are calendar
// days ('YYYY-MM-DD', UTC). Pure functions.
import type { IntervalUnit } from './constants'

export const DAY_MS = 24 * 60 * 60 * 1000

export const isoDay = (d: Date): string => d.toISOString().slice(0, 10)

export function parseDay(s: unknown): Date | null {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null
  const d = new Date(`${s}T00:00:00Z`)
  return Number.isNaN(d.getTime()) || isoDay(d) !== s ? null : d
}

/** Adds n units; months clamp to the last day (31 Jan + 1 month = 28/29 Feb). */
export function addInterval(day: string, unit: IntervalUnit, n: number): string {
  const d = parseDay(day)
  if (!d) throw new Error('invalid day')
  if (unit === 'day') return isoDay(new Date(d.getTime() + n * DAY_MS))
  if (unit === 'week') return isoDay(new Date(d.getTime() + n * 7 * DAY_MS))
  const y = d.getUTCFullYear()
  const m = d.getUTCMonth() + n
  const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate()
  return isoDay(new Date(Date.UTC(y, m, Math.min(d.getUTCDate(), lastDay))))
}

/** Whole days from `a` to `b` (b − a). */
export const daysBetween = (a: string, b: string): number => {
  const da = parseDay(a)
  const db = parseDay(b)
  if (!da || !db) return NaN
  return Math.round((db.getTime() - da.getTime()) / DAY_MS)
}

/** Due dates for `count` installments, the first on `firstDue`. */
export function installmentDueDates(firstDue: string, count: number, unit: IntervalUnit = 'month', every = 1): string[] {
  const n = Math.max(1, Math.min(60, Math.floor(count)))
  return Array.from({ length: n }, (_, i) => addInterval(firstDue, unit, i * every))
}

export interface InstallmentLike { status: string; due_date: string; last_reminder_at?: string | null; reminder_count?: number | null }

/**
 * Which reminder (if any) an installment should get today:
 *  'due'     — `beforeDays` before the due date (once);
 *  'overdue' — after the due date, then every `everyDays` (at most 6 overdue reminders).
 */
export function installmentReminder(inst: InstallmentLike, today: string, beforeDays: number, everyDays: number): 'due' | 'overdue' | null {
  if (inst.status !== 'due') return null
  const toDue = daysBetween(today, inst.due_date)
  if (!Number.isFinite(toDue)) return null
  const last = inst.last_reminder_at ? isoDay(new Date(inst.last_reminder_at)) : null
  if (toDue >= 0) {
    if (toDue <= Math.max(0, beforeDays) && !last) return 'due'
    return null
  }
  if ((inst.reminder_count || 0) >= 7) return null
  // The first overdue notice goes out right after the due date even if a
  // pre-due reminder was sent; later ones every `everyDays`.
  if (!last || daysBetween(last, inst.due_date) >= 0 || daysBetween(last, today) >= Math.max(1, everyDays)) return 'overdue'
  return null
}

export interface SubscriptionLike { status: string; next_run_on: string; remind_days_before: number; last_reminded_for?: string | null }

/** What a recurring order needs today: a reminder before the cycle, the order itself, or nothing. */
export function subscriptionAction(sub: SubscriptionLike, today: string): 'remind' | 'run' | null {
  if (sub.status !== 'active') return null
  const toRun = daysBetween(today, sub.next_run_on)
  if (!Number.isFinite(toRun)) return null
  if (toRun <= 0) return 'run'
  if (sub.remind_days_before > 0 && toRun <= sub.remind_days_before && sub.last_reminded_for !== sub.next_run_on) return 'remind'
  return null
}

/** Next delivery of a recurring order that starts again: a date that passed while it was paused becomes tomorrow. */
export const resumeDate = (nextRunOn: string, today: string): string => (nextRunOn < today ? addInterval(today, 'day', 1) : nextRunOn)

/** The customer can still answer the last reminder: until the delivery it was about, and for 7 days at least. */
export const reminderOpen = (sub: SubscriptionLike, today: string): boolean =>
  !!sub.last_reminded_for && daysBetween(today, sub.last_reminded_for) >= Math.min(sub.remind_days_before - 7, 0)

/** Next cycle date strictly after `today` (skips missed cycles instead of creating a backlog). */
export function nextCycle(from: string, unit: IntervalUnit, every: number, today: string): string {
  let next = addInterval(from, unit, every)
  let guard = 0
  while (daysBetween(today, next) <= 0 && guard++ < 1000) next = addInterval(next, unit, every)
  return next
}
