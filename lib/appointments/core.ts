// CRM scheduling — pure business logic (no I/O). Safe in the browser and on
// the server; unit-tested by scripts/test-appointments.mjs.
//
//   computeSlots      free start times for one staff member on one day
//   noShowRisk        rule-based no-show score (roadmap #108 lite)
//   dueReminders      which reminder offsets are due for an appointment
//   depositFor        deposit amount for a service under the account settings
//   parseChoice       "2", "٢", "#2", a list-reply id … → chosen option
//   queueStats        position / people ahead / estimated wait for a ticket

export const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const
export type Weekday = (typeof WEEKDAYS)[number]
export interface TimeRange { start: string; end: string } // "HH:MM"
export type WorkingHours = Partial<Record<Weekday, TimeRange[]>>
export interface Interval { start: number; end: number } // ms epoch, [start, end)

export const ACTIVE_STATUSES = ['pending_payment', 'pending', 'confirmed'] as const
export const ALL_STATUSES = ['pending_payment', 'pending', 'confirmed', 'completed', 'cancelled', 'no_show'] as const
export type AppointmentStatus = (typeof ALL_STATUSES)[number]

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$|^24:00$/

export function parseHHMM(s: unknown): number | null {
  if (typeof s !== 'string' || !HHMM.test(s)) return null
  const [h, m] = s.split(':').map(Number)
  return h * 60 + m
}

/** End of a range in minutes from the start of its day: 18:00–02:00 closes at 26:00. Null when it is no range. */
function rangeEnd(r: Partial<TimeRange> | null | undefined): number | null {
  const a = parseHHMM(r?.start), b = parseHHMM(r?.end)
  if (a === null || b === null || a === b || a === 1440) return null
  return b > a ? b : b + 1440
}

/** False when a day holds a range that says nothing (start and end alike, or an empty time). */
export function hoursComplete(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object') return false
  return WEEKDAYS.every(d => { const list = (raw as Record<string, unknown>)[d]; return !Array.isArray(list) || list.every(r => rangeEnd(r as TimeRange) !== null) })
}

/** Cleans a posted working-hours object; invalid / overlapping ranges are dropped. A range may end after midnight. */
export function sanitizeWorkingHours(raw: unknown): WorkingHours {
  const out: WorkingHours = {}
  if (!raw || typeof raw !== 'object') return out
  for (const day of WEEKDAYS) {
    const list = (raw as Record<string, unknown>)[day]
    if (!Array.isArray(list)) continue
    const ranges = list
      .map(r => ({ start: (r as TimeRange)?.start, end: (r as TimeRange)?.end }))
      .filter(r => rangeEnd(r) !== null)
      .sort((a, b) => parseHHMM(a.start)! - parseHHMM(b.start)!)
      .slice(0, 6)
    const merged: TimeRange[] = []
    for (const r of ranges) {
      const last = merged[merged.length - 1]
      if (last && parseHHMM(r.start)! < rangeEnd(last)!) continue
      merged.push({ start: r.start as string, end: r.end as string })
    }
    if (merged.length) out[day] = merged
  }
  return out
}

/** Opening ranges that touch a day, in minutes from its midnight: the end of the night before starts below 0. */
export function rangesOn(wh: WorkingHours, dateKey: string): { from: number; to: number }[] {
  const of = (key: string, shift: number) => (wh[weekdayOf(key)] || []).flatMap(r => {
    const end = rangeEnd(r)
    return end === null ? [] : [{ from: parseHHMM(r.start)! + shift, to: end + shift }]
  })
  const list = [...of(addDays(dateKey, -1), -1440).filter(r => r.to > 0), ...of(dateKey, 0)].sort((x, y) => x.from - y.from)
  const out: { from: number; to: number }[] = []
  for (const r of list) {
    const last = out[out.length - 1]
    if (last && r.from <= last.to) last.to = Math.max(last.to, r.to)
    else out.push(r)
  }
  return out
}

// ── Time-zone helpers (Intl only) ─────────────────────────────────────────────

export function validTz(tz: unknown): tz is string {
  if (typeof tz !== 'string' || !tz || tz.length > 64) return false
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true } catch { return false }
}

function wallParts(ms: number, tz: string) {
  const p = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', weekday: 'short',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(ms))
  const get = (t: string) => p.find(x => x.type === t)?.value || '0'
  return {
    y: Number(get('year')), m: Number(get('month')), d: Number(get('day')),
    h: Number(get('hour')) % 24, mi: Number(get('minute')), s: Number(get('second')),
    wd: get('weekday').toLowerCase().slice(0, 3) as Weekday,
  }
}

/** UTC ms of a wall-clock time in `tz` (two passes: correct across DST changes). */
export function wallToUtc(dateKey: string, minutes: number, tz: string): number {
  const [y, m, d] = dateKey.split('-').map(Number)
  const wall = Date.UTC(y, m - 1, d, 0, minutes, 0)
  const zone = validTz(tz) ? tz : 'UTC'
  if (zone === 'UTC') return wall
  const off = (ms: number) => { const p = wallParts(ms, zone); return Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s) - ms }
  let utc = wall - off(wall)
  utc = wall - off(utc)
  return utc
}

/** "YYYY-MM-DD" of an instant in `tz`. */
export function dateKeyIn(ms: number, tz: string): string {
  const p = wallParts(ms, validTz(tz) ? tz : 'UTC')
  return `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`
}

/** "YYYY-MM-DD HH:MM" of an instant in `tz`. */
export function localTimeIn(ms: number, tz: string): string {
  const p = wallParts(ms, validTz(tz) ? tz : 'UTC')
  return `${dateKeyIn(ms, tz)} ${String(p.h).padStart(2, '0')}:${String(p.mi).padStart(2, '0')}`
}

export function weekdayOf(dateKey: string): Weekday {
  const [y, m, d] = dateKey.split('-').map(Number)
  return WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]
}

export function addDays(dateKey: string, n: number): string {
  const [y, m, d] = dateKey.split('-').map(Number)
  const t = new Date(Date.UTC(y, m - 1, d + n))
  return t.toISOString().slice(0, 10)
}

export const isDateKey = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z'))

// ── Slots ─────────────────────────────────────────────────────────────────────

export interface SlotInput {
  dateKey: string
  tz: string
  workingHours: WorkingHours
  durationMin: number
  bufferBeforeMin?: number
  bufferAfterMin?: number
  intervalMin: number
  /** Existing appointments (with their buffers already applied) and time off. */
  busy: Interval[]
  now: number
  minNoticeMin?: number
  /** Latest start allowed (ms), e.g. now + max_advance_days. */
  latestStart?: number
}

export const overlaps = (a: Interval, b: Interval) => a.start < b.end && b.start < a.end

/** Free start times (ms) on `dateKey` for one staff member. */
export function computeSlots(p: SlotInput): number[] {
  const [dayStart, dayEnd] = [wallToUtc(p.dateKey, 0, p.tz), wallToUtc(p.dateKey, 1440, p.tz)]
  const step = Math.max(5, Math.round(p.intervalMin)) * 60_000
  const dur = Math.max(5, Math.round(p.durationMin)) * 60_000
  const before = Math.max(0, p.bufferBeforeMin || 0) * 60_000
  const after = Math.max(0, p.bufferAfterMin || 0) * 60_000
  const earliest = p.now + Math.max(0, p.minNoticeMin || 0) * 60_000
  const out: number[] = []
  for (const r of rangesOn(p.workingHours, p.dateKey)) {
    const open = wallToUtc(p.dateKey, r.from, p.tz)
    const close = wallToUtc(p.dateKey, r.to, p.tz)
    for (let s = open; s + dur <= close && s < dayEnd; s += step) {
      if (s < dayStart) continue // belongs to the evening before
      if (s < earliest) continue
      if (p.latestStart !== undefined && s > p.latestStart) continue
      const block = { start: s - before, end: s + dur + after }
      if (p.busy.some(x => overlaps(block, x))) continue
      out.push(s)
    }
  }
  return Array.from(new Set(out)).sort((x, y) => x - y)
}

/** Whether [start, start+duration) fits inside the staff member's working hours that day. */
export function withinWorkingHours(startMs: number, durationMin: number, wh: WorkingHours, tz: string): boolean {
  const key = dateKeyIn(startMs, tz)
  const end = startMs + durationMin * 60_000
  return rangesOn(wh, key).some(r => startMs >= wallToUtc(key, r.from, tz) && end <= wallToUtc(key, r.to, tz))
}

// ── No-show risk (roadmap #108 lite) ──────────────────────────────────────────

export interface RiskHistory {
  completed: number
  noShows: number
  lateCancels: number          // cancelled by the customer < 24 h before
  unconfirmedReminders: number // reminders asking to confirm that got no answer
}
export interface RiskInput {
  history: RiskHistory
  leadHours: number            // hours between booking and the appointment
  depositPaid: boolean
  customerConfirmed: boolean
}

/** 0–100. Rule-based, explainable: every factor is listed in `reasons`. */
export function noShowRisk(i: RiskInput): { score: number; reasons: string[] } {
  const reasons: string[] = []
  let s = 10
  const h = i.history
  const total = h.completed + h.noShows
  if (total === 0) { s += 15; reasons.push('new_customer') }
  if (h.noShows > 0) {
    const rate = h.noShows / Math.max(1, total)
    s += Math.min(45, 20 * h.noShows) + Math.round(rate * 20)
    reasons.push('past_no_shows')
  }
  if (h.lateCancels > 0) { s += Math.min(20, 8 * h.lateCancels); reasons.push('late_cancels') }
  if (h.unconfirmedReminders > 0) { s += Math.min(20, 10 * h.unconfirmedReminders); reasons.push('ignored_reminders') }
  if (i.leadHours > 24 * 14) { s += 10; reasons.push('booked_far_ahead') }
  if (h.completed >= 3 && h.noShows === 0) { s -= 15; reasons.push('loyal_customer') }
  if (i.customerConfirmed) { s -= 25; reasons.push('confirmed') }
  if (i.depositPaid) { s -= 30; reasons.push('deposit_paid') }
  return { score: Math.max(0, Math.min(100, Math.round(s))), reasons }
}

export const riskLevel = (score: number): 'low' | 'medium' | 'high' => (score >= 60 ? 'high' : score >= 35 ? 'medium' : 'low')

// ── Reminders ─────────────────────────────────────────────────────────────────

/**
 * Reminder offsets (minutes before the start) that are due now and not yet
 * sent. Offsets already passed when the appointment was booked are skipped
 * (the booking confirmation covers them); when several are overdue (cron
 * outage) only the closest one is sent.
 */
export function dueReminders(p: { startsAt: number; createdAt: number; offsets: number[]; sent: number[]; now: number }): number[] {
  if (p.now >= p.startsAt) return []
  const due = p.offsets
    .filter(o => o > 0 && !p.sent.includes(o))
    .filter(o => p.now >= p.startsAt - o * 60_000)
    // Skip offsets that were already passed when the appointment was booked.
    .filter(o => p.createdAt < p.startsAt - o * 60_000)
    .sort((a, b) => a - b)
  return due.length ? [due[0]] : []
}

// ── Deposits ──────────────────────────────────────────────────────────────────

export function depositFor(
  settings: { deposit_required?: boolean; deposit_type?: string; deposit_value?: number | string | null },
  service: { price?: number | string | null; deposit_override?: number | string | null },
  opts: { force?: boolean } = {},
): number {
  const price = Number(service.price) || 0
  const override = service.deposit_override === null || service.deposit_override === undefined || service.deposit_override === '' ? null : Number(service.deposit_override)
  if (override !== null && Number.isFinite(override)) return round2(Math.max(0, override))
  if (!settings.deposit_required && !opts.force) return 0
  const v = Number(settings.deposit_value) || 0
  const amount = settings.deposit_type === 'percent' ? (price * Math.min(100, v)) / 100 : v
  return round2(Math.max(0, price > 0 ? Math.min(amount, price) : amount))
}

export const round2 = (n: number) => Math.round(n * 100) / 100

// ── WhatsApp replies ──────────────────────────────────────────────────────────

const DIGITS: Record<string, string> = {
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
  '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4', '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9',
}
export const westernDigits = (s: string) => s.replace(/[٠-٩۰-۹]/g, c => DIGITS[c] || c)

/** "2", "٢", "#2", "2." → 2 (1-based, within 1..count); null otherwise. */
export function parseChoice(text: unknown, count: number): number | null {
  if (typeof text !== 'string') return null
  const m = westernDigits(text.trim()).match(/^#?\s*(\d{1,2})\s*[.)]?$/)
  if (!m) return null
  const n = Number(m[1])
  return n >= 1 && n <= count ? n : null
}

const KW: Record<'yes' | 'no' | 'cancel' | 'reschedule' | 'confirm', string[]> = {
  yes: ['yes', 'y', 'ok', 'okay', 'نعم', 'أجل', 'اي', 'ايوه', 'موافق', 'oui', 'evet', 'tamam'],
  no: ['no', 'n', 'لا', 'non', 'hayır', 'hayir'],
  confirm: ['confirm', 'confirmed', 'تأكيد', 'أكد', 'اكد', 'confirmer', 'onay', 'onayla'],
  cancel: ['cancel', 'الغاء', 'إلغاء', 'الغاء الموعد', 'annuler', 'iptal'],
  reschedule: ['reschedule', 'change', 'تغيير', 'تأجيل', 'تعديل', 'reporter', 'modifier', 'ertele', 'değiştir'],
}
export function keywordOf(text: unknown): keyof typeof KW | null {
  if (typeof text !== 'string') return null
  const t = text.trim().toLowerCase().replace(/[.!؟?]+$/, '')
  for (const k of Object.keys(KW) as (keyof typeof KW)[]) if (KW[k].includes(t)) return k
  return null
}

/** Whether `text` starts the WhatsApp booking flow for one of the account's keywords. */
export function matchesKeyword(text: unknown, keywords: string[]): boolean {
  if (typeof text !== 'string') return false
  const t = text.trim().toLowerCase()
  return !!t && keywords.some(k => k && t === k.trim().toLowerCase())
}

// ── Queue ─────────────────────────────────────────────────────────────────────

export function queueStats(tickets: { id: string; number: number; status: string }[], ticketId: string, avgServiceMin: number) {
  const waiting = tickets.filter(t => t.status === 'waiting').sort((a, b) => a.number - b.number)
  const idx = waiting.findIndex(t => t.id === ticketId)
  const ahead = idx < 0 ? 0 : idx
  return { ahead, position: idx < 0 ? null : idx + 1, waitMin: ahead * Math.max(1, avgServiceMin), waitingTotal: waiting.length }
}

/** "A-007" */
export const ticketLabel = (prefix: string | null | undefined, n: number) => `${(prefix || '').trim() ? `${(prefix || '').trim()}-` : ''}${String(n).padStart(3, '0')}`

// ── Misc ──────────────────────────────────────────────────────────────────────

export const cleanPhone = (s: unknown) => (typeof s === 'string' ? westernDigits(s).replace(/[^0-9]/g, '') : '')
export const validPhone = (s: unknown) => { const p = cleanPhone(s); return p.length >= 7 && p.length <= 15 }

export function slugify(s: string): string {
  return s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)
}
export const SLUG_RE = /^(?!(?:manage|t)$)[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/ // 'manage' / 't' are routes (/book/manage, /e/t)

export const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/

// ── Google Calendar pull (pure part, used by ./google.ts) ─────────────────────

export interface GEvent {
  id: string; status?: string; transparency?: string; summary?: string
  start?: { dateTime?: string; date?: string }; end?: { dateTime?: string; date?: string }
  extendedProperties?: { private?: Record<string, string> }
}

/** Pure: Google events → busy blocks + changes to WABEK appointments. Unit-tested. */
export function planGoogleSync(events: GEvent[], tz: string): {
  busy: { start: string; end: string; external_id: string }[]
  moved: { appointmentId: string; start: string; end: string }[]
  deleted: string[]
} {
  const busy: { start: string; end: string; external_id: string }[] = []
  const moved: { appointmentId: string; start: string; end: string }[] = []
  const deleted: string[] = []
  for (const ev of events) {
    const ours = ev.extendedProperties?.private?.wabek_appointment_id
    if (ours) {
      if (ev.status === 'cancelled') deleted.push(ours)
      else if (ev.start?.dateTime && ev.end?.dateTime) moved.push({ appointmentId: ours, start: new Date(ev.start.dateTime).toISOString(), end: new Date(ev.end.dateTime).toISOString() })
      continue
    }
    if (ev.status === 'cancelled' || ev.transparency === 'transparent') continue
    let s: number | null = null, e: number | null = null
    if (ev.start?.dateTime && ev.end?.dateTime) { s = Date.parse(ev.start.dateTime); e = Date.parse(ev.end.dateTime) }
    else if (ev.start?.date && ev.end?.date) { s = wallToUtc(ev.start.date, 0, tz); e = wallToUtc(ev.end.date, 0, tz) }
    if (s === null || e === null || !Number.isFinite(s) || !Number.isFinite(e) || e <= s) continue
    busy.push({ start: new Date(s).toISOString(), end: new Date(e).toISOString(), external_id: ev.id })
  }
  return { busy, moved, deleted }
}
