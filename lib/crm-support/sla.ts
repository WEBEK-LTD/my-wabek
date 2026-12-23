// Support tickets — SLA arithmetic (pure: safe in the browser, the API and tests).
//
// A policy gives, per priority, a first-response and a resolution target in
// minutes. With business hours on, only minutes inside the account's opening
// hours count (in the account's time zone); otherwise the clock runs 24/7.
import { dayKeyInTz, validTimeZone, zonedWallToUtc } from '../tz-dates'

export const TICKET_PRIORITIES = ['low', 'normal', 'high', 'urgent'] as const
export type TicketPriority = (typeof TICKET_PRIORITIES)[number]

export const TICKET_STATUSES = ['open', 'pending', 'on_hold', 'resolved', 'closed'] as const
export type TicketStatus = (typeof TICKET_STATUSES)[number]

/** Statuses where the SLA clock no longer matters. */
export const DONE_STATUSES: readonly TicketStatus[] = ['resolved', 'closed']

export interface DayHours { open: boolean; start: string; end: string } // "09:00" – "17:00"
export interface BusinessHours { timezone: string; days: DayHours[] }     // days[0] = Sunday

export interface SlaTarget {
  priority: TicketPriority
  first_response_minutes: number | null
  resolution_minutes: number | null
  business_hours: boolean
}

export const DEFAULT_BUSINESS_HOURS: BusinessHours = {
  timezone: 'UTC',
  days: [0, 1, 2, 3, 4, 5, 6].map(d => ({ open: d >= 1 && d <= 5, start: '09:00', end: '17:00' })),
}

export const DEFAULT_SLA: Record<TicketPriority, Omit<SlaTarget, 'priority'>> = {
  urgent: { first_response_minutes: 30, resolution_minutes: 4 * 60, business_hours: false },
  high: { first_response_minutes: 60, resolution_minutes: 8 * 60, business_hours: true },
  normal: { first_response_minutes: 4 * 60, resolution_minutes: 24 * 60, business_hours: true },
  low: { first_response_minutes: 8 * 60, resolution_minutes: 72 * 60, business_hours: true },
}

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$|^24:00$/

export function isPriority(v: unknown): v is TicketPriority {
  return typeof v === 'string' && (TICKET_PRIORITIES as readonly string[]).includes(v)
}
export function isStatus(v: unknown): v is TicketStatus {
  return typeof v === 'string' && (TICKET_STATUSES as readonly string[]).includes(v)
}

const toMinutes = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number)
  return h * 60 + m
}

/** Opening and closing time of a day in minutes; closing at or before opening means on the next day (16:00–00:00, 22:00–06:00). */
export function openSpan(d: DayHours): [number, number] | null {
  if (!d.open) return null
  const start = toMinutes(d.start), end = toMinutes(d.end)
  return [start, end > start ? end : end + 1440]
}

/** Sanitise stored / posted business hours. Returns null when unusable. `fallbackTz`: the account's own zone, for hours without one. */
export function parseBusinessHours(raw: unknown, fallbackTz = 'UTC'): BusinessHours | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as { timezone?: unknown; days?: unknown }
  if (!Array.isArray(r.days) || r.days.length !== 7) return null
  const days: DayHours[] = []
  for (const d of r.days) {
    const x = (d || {}) as Record<string, unknown>
    const start = typeof x.start === 'string' && HHMM.test(x.start) ? x.start : '09:00'
    const end = typeof x.end === 'string' && HHMM.test(x.end) ? x.end : '17:00'
    days.push({ open: x.open === true, start, end: end === '24:00' ? '00:00' : end }) // a time input cannot show 24:00
  }
  return { timezone: validTimeZone(r.timezone) ? r.timezone : fallbackTz, days }
}

/** Sanitise a minutes value: positive integer up to 90 days, or null (no target). */
export function parseMinutes(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null
  const n = typeof v === 'number' ? v : Number(v)
  if (!Number.isFinite(n) || n <= 0) return null
  return Math.min(Math.round(n), 90 * 24 * 60)
}

/**
 * `minutes` after `start`, counting only opening hours when `hours` is given.
 * Falls back to wall-clock minutes when no day is open (a misconfiguration
 * must never make a ticket "never due").
 */
export function addBusinessMinutes(start: Date, minutes: number, hours: BusinessHours | null): Date {
  if (!hours || !hours.days.some(d => d.open) || minutes <= 0) return new Date(start.getTime() + Math.max(0, minutes) * 60_000)
  const tz = hours.timezone
  let remaining = minutes * 60_000
  let cursor = start.getTime()
  const [y0, m0, d0] = dayKeyInTz(start, tz).split('-').map(Number)
  // From the day before: its hours may run past midnight.
  for (let i = -1; i < 800; i++) {
    const weekday = new Date(Date.UTC(y0, m0 - 1, d0 + i)).getUTCDay()
    const span = openSpan(hours.days[weekday])
    if (!span) continue
    const openAt = zonedWallToUtc(y0, m0, d0 + i, tz, 0, span[0]).getTime()
    const closeAt = zonedWallToUtc(y0, m0, d0 + i, tz, 0, span[1]).getTime()
    const from = Math.max(cursor, openAt)
    if (from >= closeAt) continue
    const avail = closeAt - from
    if (remaining <= avail) return new Date(from + remaining)
    remaining -= avail
    cursor = closeAt
  }
  return new Date(start.getTime() + minutes * 60_000)
}

export interface DueDates { first_response_due_at: string | null; resolution_due_at: string | null }

/** Due dates for a ticket created (or re-prioritised) at `from`. */
export function computeDueDates(from: Date, target: SlaTarget | null | undefined, hours: BusinessHours | null): DueDates {
  if (!target) return { first_response_due_at: null, resolution_due_at: null }
  const h = target.business_hours ? hours : null
  return {
    first_response_due_at: target.first_response_minutes ? addBusinessMinutes(from, target.first_response_minutes, h).toISOString() : null,
    resolution_due_at: target.resolution_minutes ? addBusinessMinutes(from, target.resolution_minutes, h).toISOString() : null,
  }
}

export interface SlaTicket {
  status: string
  first_response_at?: string | null
  first_response_due_at?: string | null
  resolution_due_at?: string | null
  resolved_at?: string | null
  /** 1 = the first response was escalated, 2 = the resolution. */
  escalation_level?: number | null
}

/**
 * Whether a ticket is late, and how far it was escalated, once its due times
 * changed. The level only goes down here: a target that is already missed is
 * escalated by the next sweep, so its manager is told.
 */
export function reassessSla(t: SlaTicket, now: Date = new Date()): { sla_breached: boolean; escalation_level: number } {
  const past = (due: string | null | undefined, at: number) => !!due && Date.parse(due) <= at
  const lateFirst = past(t.first_response_due_at, t.first_response_at ? Date.parse(t.first_response_at) - 1 : now.getTime())
  const level = Math.min(t.escalation_level || 0, past(t.resolution_due_at, now.getTime()) ? 2 : lateFirst ? 1 : 0)
  return { sla_breached: level > 0, escalation_level: level }
}

export type SlaState = 'none' | 'ok' | 'at_risk' | 'breached' | 'met'

/** Which SLA clock was breached at `now` and is not escalated yet (null = none). */
export function breachKind(t: SlaTicket, now: Date = new Date()): 'first_response' | 'resolution' | null {
  if (DONE_STATUSES.includes(t.status as TicketStatus)) return null
  const n = now.getTime()
  if (!t.escalation_level && !t.first_response_at && t.first_response_due_at && Date.parse(t.first_response_due_at) <= n) return 'first_response'
  if (t.resolution_due_at && Date.parse(t.resolution_due_at) <= n) return 'resolution'
  return null
}

/**
 * State of the clock that matters now (first response until answered, then
 * resolution). "at_risk" = less than 25% of the window (or 30 min) left.
 */
export function slaState(t: SlaTicket & { created_at?: string | null }, now: Date = new Date()): { state: SlaState; due: string | null; clock: 'first_response' | 'resolution' | null } {
  const done = DONE_STATUSES.includes(t.status as TicketStatus)
  const firstPending = !t.first_response_at && !!t.first_response_due_at && !done
  const clock: 'first_response' | 'resolution' | null = firstPending ? 'first_response' : t.resolution_due_at ? 'resolution' : null
  const due = clock === 'first_response' ? t.first_response_due_at! : clock === 'resolution' ? t.resolution_due_at! : null
  if (!due || !clock) return { state: 'none', due: null, clock: null }
  const dueMs = Date.parse(due)
  if (done) {
    const at = t.resolved_at ? Date.parse(t.resolved_at) : now.getTime()
    return { state: at <= dueMs ? 'met' : 'breached', due, clock }
  }
  const left = dueMs - now.getTime()
  if (left <= 0) return { state: 'breached', due, clock }
  const created = t.created_at ? Date.parse(t.created_at) : NaN
  const window = Number.isFinite(created) ? dueMs - created : NaN
  const riskAt = Number.isFinite(window) && window > 0 ? window * 0.25 : 30 * 60_000
  return { state: left <= riskAt ? 'at_risk' : 'ok', due, clock }
}
