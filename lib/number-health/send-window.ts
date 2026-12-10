// Quiet hours by the recipient's local time, Ramadan mode (post-iftar send
// windows) and Hijri dates. Pure (browser + server); uses Intl only.

import { countryOfPhone, RAMADAN_COUNTRIES } from './countries'

export interface SendRules {
  quiet_enabled: boolean
  quiet_start: string          // 'HH:MM' local — no sends from here…
  quiet_end: string            // …until here (may wrap midnight)
  quiet_weekend_days: number[] // 0=Sun … 6=Sat, whole-day quiet (e.g. [5] = Friday)
  ramadan_mode: 'off' | 'auto' | 'on'  // auto = during Ramadan (Umm al-Qura); on = always (testing / owner override)
  ramadan_start: string        // 'HH:MM' local — window opens (after iftar)
  ramadan_end: string          // 'HH:MM' local — window closes
  ramadan_scope: 'muslim_countries' | 'all'
  default_tz: string           // when the phone's country is unknown
}

export const DEFAULT_RULES: SendRules = {
  quiet_enabled: true, quiet_start: '21:00', quiet_end: '09:00', quiet_weekend_days: [],
  ramadan_mode: 'auto', ramadan_start: '20:30', ramadan_end: '01:00', ramadan_scope: 'muslim_countries',
  default_tz: 'UTC',
}

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/
export const isHHMM = (v: unknown): v is string => typeof v === 'string' && HHMM.test(v)
export const toMinutes = (v: string) => { const m = v.match(HHMM); return m ? Number(m[1]) * 60 + Number(m[2]) : 0 }

/** Whether minute-of-day `m` is inside [start, end) — the window may wrap midnight. start == end = empty. */
export function inWindow(m: number, start: number, end: number): boolean {
  if (start === end) return false
  return start < end ? m >= start && m < end : m >= start || m < end
}

const fmtCache = new Map<string, Intl.DateTimeFormat>()
function fmt(tz: string, cal?: string): Intl.DateTimeFormat {
  const key = `${tz}|${cal || ''}`
  let f = fmtCache.get(key)
  if (!f) {
    f = cal
      ? new Intl.DateTimeFormat(`en-u-ca-${cal}`, { timeZone: tz, year: 'numeric', month: 'numeric', day: 'numeric' })
      : new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', weekday: 'short', hour: '2-digit', minute: '2-digit', year: 'numeric', month: '2-digit', day: '2-digit' })
    fmtCache.set(key, f)
  }
  return f
}

export function safeTz(tz: unknown, fallback = 'UTC'): string {
  if (typeof tz !== 'string' || !tz) return fallback
  try { fmt(tz); return tz } catch { return fallback }
}

const DOW: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }

export function localClock(at: Date, tz: string): { minutes: number; dow: number; dayKey: string } {
  const p = fmt(tz).formatToParts(at)
  const g = (t: string) => p.find(x => x.type === t)?.value || ''
  return {
    minutes: (Number(g('hour')) % 24) * 60 + Number(g('minute')),
    dow: DOW[g('weekday')] ?? 0,
    dayKey: `${g('year')}-${g('month')}-${g('day')}`,
  }
}

/** Hijri (Umm al-Qura) date of an instant in `tz`. */
export function hijri(at: Date, tz = 'Asia/Riyadh'): { y: number; m: number; d: number } {
  const p = fmt(safeTz(tz), 'islamic-umalqura').formatToParts(at)
  const g = (t: string) => Number(p.find(x => x.type === t)?.value || 0)
  return { y: g('year'), m: g('month'), d: g('day') }
}

export const isRamadan = (at: Date, tz?: string) => hijri(at, tz).m === 9

export interface WindowDecision {
  ok: boolean
  reason?: 'quiet_hours' | 'weekend' | 'ramadan'
  /** First allowed instant (when not ok). */
  notBefore?: Date
  tz: string
  iso2: string | null
}

function allowedNow(rules: SendRules, at: Date, tz: string, iso2: string | null): { ok: boolean; reason?: WindowDecision['reason'] } {
  const clock = localClock(at, tz)
  const ramadanApplies = rules.ramadan_mode !== 'off'
    && (rules.ramadan_scope === 'all' || (!!iso2 && RAMADAN_COUNTRIES.has(iso2)))
    && (rules.ramadan_mode === 'on' || isRamadan(at, tz))
  if (ramadanApplies) {
    const s = toMinutes(rules.ramadan_start), e = toMinutes(rules.ramadan_end)
    if (s !== e && !inWindow(clock.minutes, s, e)) return { ok: false, reason: 'ramadan' }
    return { ok: true }
  }
  if (!rules.quiet_enabled) return { ok: true }
  if (rules.quiet_weekend_days?.includes(clock.dow)) return { ok: false, reason: 'weekend' }
  if (inWindow(clock.minutes, toMinutes(rules.quiet_start), toMinutes(rules.quiet_end))) return { ok: false, reason: 'quiet_hours' }
  return { ok: true }
}

/**
 * May we message `phone` at `at`? When not, `notBefore` is the next allowed
 * moment (15-minute steps, at most 8 days ahead; never null when not ok).
 */
export function sendWindow(rules: SendRules, phone: unknown, at: Date = new Date()): WindowDecision {
  const c = countryOfPhone(phone)
  const tz = safeTz(c?.tz || rules.default_tz)
  const iso2 = c?.iso2 || null
  const now = allowedNow(rules, at, tz, iso2)
  if (now.ok) return { ok: true, tz, iso2 }
  // Next quarter hour, then step forward.
  let t = Math.ceil((at.getTime() + 1) / 900000) * 900000
  const limit = at.getTime() + 8 * 86400000
  while (t <= limit) {
    if (allowedNow(rules, new Date(t), tz, iso2).ok) return { ok: false, reason: now.reason, notBefore: new Date(t), tz, iso2 }
    t += 900000
  }
  // Rules that never allow sending (e.g. every weekday quiet): don't block forever.
  return { ok: false, reason: now.reason, notBefore: new Date(at.getTime() + 86400000), tz, iso2 }
}

export function sanitizeRules(raw: Partial<SendRules> | null | undefined): SendRules {
  const r = { ...DEFAULT_RULES, ...(raw || {}) }
  return {
    quiet_enabled: r.quiet_enabled !== false,
    quiet_start: isHHMM(r.quiet_start) ? r.quiet_start : DEFAULT_RULES.quiet_start,
    quiet_end: isHHMM(r.quiet_end) ? r.quiet_end : DEFAULT_RULES.quiet_end,
    quiet_weekend_days: Array.isArray(r.quiet_weekend_days) ? Array.from(new Set(r.quiet_weekend_days.map(Number).filter(n => Number.isInteger(n) && n >= 0 && n <= 6))).sort() : [],
    ramadan_mode: r.ramadan_mode === 'off' || r.ramadan_mode === 'on' ? r.ramadan_mode : 'auto',
    ramadan_start: isHHMM(r.ramadan_start) ? r.ramadan_start : DEFAULT_RULES.ramadan_start,
    ramadan_end: isHHMM(r.ramadan_end) ? r.ramadan_end : DEFAULT_RULES.ramadan_end,
    ramadan_scope: r.ramadan_scope === 'all' ? 'all' : 'muslim_countries',
    default_tz: safeTz(r.default_tz),
  }
}

// ── Seasonal occasions ───────────────────────────────────────────────────────

export type OccasionId =
  | 'ramadan_start' | 'eid_al_fitr' | 'eid_al_adha' | 'islamic_new_year' | 'mawlid'
  | 'new_year' | 'saudi_founding_day' | 'kuwait_national_day' | 'mothers_day_arab' | 'saudi_national_day'
  | 'turkey_republic_day' | 'bastille_day' | 'morocco_throne_day' | 'egypt_revolution_day'
  | 'uae_national_day' | 'bahrain_national_day' | 'qatar_national_day' | 'black_friday'

export interface Occasion {
  id: OccasionId
  date: string            // YYYY-MM-DD (Gregorian)
  hijri: boolean          // date comes from the Hijri calendar (may shift by a day with moon sighting)
  countries: string[]     // [] = everywhere
  category: 'religious' | 'national' | 'commercial'
}

const HIJRI_OCCASIONS: Array<{ id: OccasionId; m: number; d: number }> = [
  { id: 'ramadan_start', m: 9, d: 1 }, { id: 'eid_al_fitr', m: 10, d: 1 }, { id: 'eid_al_adha', m: 12, d: 10 },
  { id: 'islamic_new_year', m: 1, d: 1 }, { id: 'mawlid', m: 3, d: 12 },
]
const FIXED: Array<{ id: OccasionId; m: number; d: number; countries: string[]; category: Occasion['category'] }> = [
  { id: 'new_year', m: 1, d: 1, countries: [], category: 'commercial' },
  { id: 'saudi_founding_day', m: 2, d: 22, countries: ['SA'], category: 'national' },
  { id: 'kuwait_national_day', m: 2, d: 25, countries: ['KW'], category: 'national' },
  { id: 'mothers_day_arab', m: 3, d: 21, countries: ['EG', 'JO', 'LB', 'SY', 'IQ', 'PS', 'AE', 'SA', 'KW', 'QA', 'BH', 'OM'], category: 'commercial' },
  { id: 'bastille_day', m: 7, d: 14, countries: ['FR'], category: 'national' },
  { id: 'egypt_revolution_day', m: 7, d: 23, countries: ['EG'], category: 'national' },
  { id: 'morocco_throne_day', m: 7, d: 30, countries: ['MA'], category: 'national' },
  { id: 'saudi_national_day', m: 9, d: 23, countries: ['SA'], category: 'national' },
  { id: 'turkey_republic_day', m: 10, d: 29, countries: ['TR'], category: 'national' },
  { id: 'uae_national_day', m: 12, d: 2, countries: ['AE'], category: 'national' },
  { id: 'bahrain_national_day', m: 12, d: 16, countries: ['BH'], category: 'national' },
  { id: 'qatar_national_day', m: 12, d: 18, countries: ['QA'], category: 'national' },
]

const pad = (n: number) => String(n).padStart(2, '0')
const keyOf = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`

/** Black Friday: the day after the 4th Thursday of November. */
function blackFriday(year: number): string {
  const nov1 = new Date(Date.UTC(year, 10, 1))
  const firstThu = 1 + ((4 - nov1.getUTCDay() + 7) % 7)
  return `${year}-11-${pad(firstThu + 21 + 1)}`
}

/** Occasions from `from` (inclusive) for the next `days` days, sorted by date. */
export function upcomingOccasions(from: Date = new Date(), days = 365): Occasion[] {
  const out: Occasion[] = []
  const start = Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate())
  for (let i = 0; i <= days; i++) {
    const day = new Date(start + i * 86400000)
    // Noon in Riyadh: the Hijri day of that civil date.
    const h = hijri(new Date(day.getTime() + 9 * 3600000), 'Asia/Riyadh')
    for (const o of HIJRI_OCCASIONS) if (h.m === o.m && h.d === o.d) {
      out.push({ id: o.id, date: keyOf(day), hijri: true, countries: [], category: 'religious' })
    }
    for (const o of FIXED) if (day.getUTCMonth() + 1 === o.m && day.getUTCDate() === o.d) {
      out.push({ id: o.id, date: keyOf(day), hijri: false, countries: o.countries, category: o.category })
    }
    if (keyOf(day) === blackFriday(day.getUTCFullYear())) out.push({ id: 'black_friday', date: keyOf(day), hijri: false, countries: [], category: 'commercial' })
  }
  return out
}
