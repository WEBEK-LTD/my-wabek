// Timing rules for the growth runner — pure (no imports; unit-tested).

export interface CartStep { delay_minutes: number }

/**
 * When the next reminder of a cart is due: step `sent` (0-based) is due
 * `steps[sent].delay_minutes` after the cart was abandoned. null = no more.
 */
export function nextCartReminderAt(abandonedAt: string | Date, sent: number, steps: CartStep[], maxSteps = 3): Date | null {
  const usable = steps.slice(0, Math.max(0, Math.min(3, maxSteps)))
  if (sent >= usable.length) return null
  const base = new Date(abandonedAt).getTime()
  const delay = Math.max(15, Math.min(60 * 24 * 14, Math.floor(Number(usable[sent].delay_minutes) || 0)))
  return new Date(base + delay * 60_000)
}

/** A reminder sent up to this late still counts as on time. */
const LATE_MS = 30 * 60_000

/**
 * When the reminder after `step` is due, once `step` was dealt with at `now`. Usually as
 * planned; after a late one (number offline, reminders off for a while) the customer gets the
 * same pause between the two messages as in the plan.
 */
export function cartReminderAfter(abandonedAt: string | Date, step: number, steps: CartStep[], maxSteps: number, now = new Date()): Date | null {
  const planned = nextCartReminderAt(abandonedAt, step + 1, steps, maxSteps)
  const last = nextCartReminderAt(abandonedAt, step, steps, maxSteps)
  if (!planned || !last || now.getTime() - last.getTime() < LATE_MS) return planned
  return new Date(now.getTime() + Math.max(15 * 60_000, planned.getTime() - last.getTime()))
}

/** Why a reminder plan cannot work: a reminder that is not later than the one before it, or that is due when the cart is already given up. `step` counts from 1. */
export function cartStepsProblem(steps: CartStep[], expireDays: number): { code: 'cart_steps_order' | 'cart_step_after_stop'; step: number } | null {
  for (let i = 0; i < steps.length; i++) {
    if (i > 0 && steps[i].delay_minutes <= steps[i - 1].delay_minutes) return { code: 'cart_steps_order', step: i + 1 }
    if (steps[i].delay_minutes >= expireDays * 1440) return { code: 'cart_step_after_stop', step: i + 1 }
  }
  return null
}

/** Sanitised cart steps: 1–3 steps, increasing delays, ≥ 15 minutes, ≤ 14 days. */
export function sanitizeCartSteps<T extends CartStep>(steps: T[] | unknown): T[] {
  if (!Array.isArray(steps)) return []
  const out: T[] = []
  let prev = 0
  for (const s of steps.slice(0, 10)) {
    if (out.length >= 3) break
    if (!s || typeof s !== 'object') continue
    const d = Math.max(15, Math.min(60 * 24 * 14, Math.floor(Number((s as CartStep).delay_minutes) || 0)))
    if (d <= prev) continue
    out.push({ ...(s as T), delay_minutes: d })
    prev = d
  }
  return out
}

/** Month and day of a date string in common forms: YYYY-MM-DD, DD/MM/YYYY, DD-MM, MM-DD (with year). */
export function parseMonthDay(raw: unknown): { month: number; day: number } | null {
  if (typeof raw !== 'string' && !(raw instanceof Date)) return null
  if (raw instanceof Date) return Number.isNaN(raw.getTime()) ? null : { month: raw.getUTCMonth() + 1, day: raw.getUTCDate() }
  const s = raw.trim()
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/)
  if (m) return valid(Number(m[2]), Number(m[3]))
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/)
  if (m) return valid(Number(m[2]), Number(m[1])) // day first (most of the world)
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})$/)
  if (m) return valid(Number(m[2]), Number(m[1]))
  return null
}

function valid(month: number, day: number) {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null
  const max = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]
  return day <= max ? { month, day } : null
}

/** Date parts of `now` in a time zone (falls back to UTC on a bad zone). */
export function partsInZone(now: Date, timeZone: string): { year: number; month: number; day: number; hour: number } {
  try {
    const f = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', hourCycle: 'h23' })
    const p = Object.fromEntries(f.formatToParts(now).map(x => [x.type, x.value]))
    return { year: Number(p.year), month: Number(p.month), day: Number(p.day), hour: Number(p.hour) % 24 }
  } catch {
    return { year: now.getUTCFullYear(), month: now.getUTCMonth() + 1, day: now.getUTCDate(), hour: now.getUTCHours() }
  }
}

/** Birthday today? 29 Feb birthdays are celebrated on 28 Feb in non-leap years. */
export function isBirthdayToday(birth: { month: number; day: number }, today: { year: number; month: number; day: number }): boolean {
  if (birth.month === 2 && birth.day === 29 && !isLeap(today.year)) return today.month === 2 && today.day === 28
  return birth.month === today.month && birth.day === today.day
}

const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0

/** Whole days from `today` (Y-M-D) until the date string (YYYY-MM-DD…); null when unparsable. */
export function daysUntil(dateStr: unknown, today: { year: number; month: number; day: number }): number | null {
  if (typeof dateStr !== 'string') return null
  const m = dateStr.trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})/)
  if (!m) return null
  const target = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  const base = Date.UTC(today.year, today.month - 1, today.day)
  return Math.round((target - base) / 86_400_000)
}

/** Inactive long enough for a win-back: last activity at least `days` ago. */
export function isInactive(lastActivity: string | null | undefined, days: number, now = new Date()): boolean {
  if (!lastActivity) return false // never active: not a "win-back" (never won)
  const t = new Date(lastActivity).getTime()
  if (Number.isNaN(t)) return false
  return now.getTime() - t >= days * 86_400_000
}

/** Review page routing: at or above the threshold → public Google review; below → private feedback. */
export function reviewRoute(rating: number, threshold: number): 'google' | 'feedback' {
  const t = Math.min(5, Math.max(1, Math.round(threshold || 4)))
  return rating >= t ? 'google' : 'feedback'
}
