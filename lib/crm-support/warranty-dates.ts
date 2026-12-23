// Warranties & maintenance — calendar-date logic (pure, browser-safe).
// Dates are plain "YYYY-MM-DD" strings (Postgres `date`), never instants.

import { failureReason, type FailureReason } from '../message-logs/reasons'

const ISO = /^(\d{4})-(\d{2})-(\d{2})$/

export function isIsoDate(v: unknown): v is string {
  if (typeof v !== 'string' || !ISO.test(v)) return false
  const [y, m, d] = v.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
}

const toUtc = (iso: string) => { const [y, m, d] = iso.split('-').map(Number); return Date.UTC(y, m - 1, d) }
const fromUtc = (ms: number) => new Date(ms).toISOString().slice(0, 10)

/** `iso` + n days. */
export function addDays(iso: string, n: number): string {
  return fromUtc(toUtc(iso) + n * 86_400_000)
}

/** `iso` + n months, clamped to the end of the month (Jan 31 + 1 month = Feb 28/29). */
export function addMonths(iso: string, n: number): string {
  const [y, m, d] = iso.split('-').map(Number)
  const target = new Date(Date.UTC(y, m - 1 + n, 1))
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate()
  return fromUtc(Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), Math.min(d, last)))
}

/** Last covered day of a warranty of `months` starting on `start` (12 months from 2026-01-15 → 2027-01-14). */
export function expiryFromMonths(start: string, months: number): string {
  return addDays(addMonths(start, months), -1)
}

/** Whole days from `a` to `b` (negative when b is before a). */
export function daysBetween(a: string, b: string): number {
  return Math.round((toUtc(b) - toUtc(a)) / 86_400_000)
}

/** Today's date in a time zone (default UTC). */
export function todayIn(tz?: string | null, now: Date = new Date()): string {
  try {
    const p = new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
    if (ISO.test(p)) return p
  } catch { /* fall through */ }
  return now.toISOString().slice(0, 10)
}

export type WarrantyState = 'active' | 'expiring' | 'expired' | 'void'

/** active → expiring (≤ `soonDays` left) → expired (after the last day). */
export function warrantyState(w: { status?: string | null; expires_on: string }, today: string, soonDays = 30): WarrantyState {
  if (w.status === 'void') return 'void'
  const left = daysBetween(today, w.expires_on)
  if (left < 0) return 'expired'
  return left <= soonDays ? 'expiring' : 'active'
}

/** Whether the one expiry reminder of a warranty is due today. */
export function warrantyReminderDue(w: { status?: string | null; expires_on: string; remind_days_before: number; reminder_sent_at?: string | null }, today: string): boolean {
  if (w.status === 'void' || w.reminder_sent_at || !(w.remind_days_before > 0)) return false
  const left = daysBetween(today, w.expires_on)
  return left >= 0 && left <= w.remind_days_before
}

export type MaintenanceState = 'scheduled' | 'due_soon' | 'overdue' | 'ended' | 'paused'

export function maintenanceState(p: { is_active?: boolean | null; next_due_on: string; ends_on?: string | null; remind_days_before?: number | null }, today: string): MaintenanceState {
  if (p.is_active === false) return 'paused'
  if (p.ends_on && daysBetween(p.ends_on, p.next_due_on) > 0) return 'ended'
  const left = daysBetween(today, p.next_due_on)
  if (left < 0) return 'overdue'
  return left <= Math.max(7, p.remind_days_before || 0) ? 'due_soon' : 'scheduled'
}

/** Whether a maintenance reminder for the current due date is due today (once per due date). */
export function maintenanceReminderDue(p: { is_active?: boolean | null; next_due_on: string; ends_on?: string | null; remind_days_before: number; reminder_sent_for?: string | null }, today: string): boolean {
  if (p.is_active === false || !(p.remind_days_before > 0)) return false
  if (p.reminder_sent_for === p.next_due_on) return false
  if (p.ends_on && daysBetween(p.ends_on, p.next_due_on) > 0) return false
  const left = daysBetween(today, p.next_due_on)
  return left >= -1 && left <= p.remind_days_before
}

/** Next due date after a visit on `doneOn`: one interval after the visit. */
export function nextDueAfterDone(doneOn: string, intervalMonths: number): string {
  return addMonths(doneOn, intervalMonths)
}

/** Reminders reach customers between 9:00 and 20:00 on the account's clock. */
export function reminderHours(tz?: string | null, now: Date = new Date()): boolean {
  let hour = now.getUTCHours()
  try { hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: tz || 'UTC', hour: 'numeric', hourCycle: 'h23' }).format(now)) } catch { /* unknown zone: UTC */ }
  return hour >= 9 && hour < 20
}

// Trying again cannot help (or could send it twice): the person has to act.
const FINAL: FailureReason[] = [
  'not_on_whatsapp', 'invalid_recipient', 'outside_window', 'marketing_opt_out', 'opted_out', 'blocked_contact', 'template_params', 'template_missing',
  'template_paused', 'template_disabled', 'template_format', 'text_too_long', 'not_confirmed',
]
const RETRY_EVERY = 3600_000
const RETRY_FOR = 3 * 86_400_000

export interface ReminderResult { reminder_error: string | null; reminder_failed_at: string | null; reminder_retry_at: string | null }
/** Nothing went wrong (yet): sent, or a new date. */
export const NO_FAILURE: ReminderResult = { reminder_error: null, reminder_failed_at: null, reminder_retry_at: null }

/** What to store after a failed try: again every hour for three days, unless that cannot help. */
export function reminderFailed(error: string | null | undefined, failedAt: string | null | undefined, now: Date): ReminderResult {
  const reason = error || 'send_failed'
  const first = failedAt || now.toISOString()
  const again = !FINAL.includes(failureReason(reason, reason)) && now.getTime() - Date.parse(first) < RETRY_FOR
  return { reminder_error: reason.slice(0, 300), reminder_failed_at: first, reminder_retry_at: again ? new Date(now.getTime() + RETRY_EVERY).toISOString() : null }
}

/** Fill {{name}} {{product}} {{date}} placeholders of a reminder text. */
export function fillReminder(text: string, vars: { name?: string | null; product?: string | null; date?: string | null }): string {
  return text.replace(/\{\{\s*(name|product|date)\s*\}\}/g, (_m, k: 'name' | 'product' | 'date') => String(vars[k] ?? '').trim())
}
