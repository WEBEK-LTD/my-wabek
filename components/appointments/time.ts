// Client-side time helpers for the scheduling screens: everything is shown in
// the BUSINESS time zone (appointment_settings.timezone), not the browser's.
import { symbolOrder } from '@/lib/symbol-order'
import { addDays, dateKeyIn, wallToUtc, weekdayOf, WEEKDAYS } from '@/lib/appointments/core'

export { addDays, dateKeyIn, wallToUtc, weekdayOf, WEEKDAYS }

/** Minutes since midnight (business time) of an instant. */
export function wallMinutes(iso: string | number, tz: string): number {
  try {
    const p = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(iso))
    const h = Number(p.find(x => x.type === 'hour')?.value || 0) % 24
    const m = Number(p.find(x => x.type === 'minute')?.value || 0)
    return h * 60 + m
  } catch { return 0 }
}

/** First day of the week containing `key` (Saturday for Arabic, Monday otherwise). */
export function weekStart(key: string, lang: string): string {
  const startIdx = lang === 'ar' ? 6 : 1
  const idx = WEEKDAYS.indexOf(weekdayOf(key))
  return addDays(key, -((idx - startIdx + 7) % 7))
}

export const monthStart = (key: string) => `${key.slice(0, 7)}-01`
export function addMonths(key: string, n: number): string {
  const [y, m] = key.split('-').map(Number)
  const d = new Date(Date.UTC(y, m - 1 + n, 1))
  return d.toISOString().slice(0, 10)
}
/** Minutes since midnight as HH:MM, for time fields. */
export const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
export const daysInRange = (from: string, count: number) => Array.from({ length: count }, (_, i) => addDays(from, i))

/** Instant → value of a date-and-time field, in the business time zone. */
export function toZoneInput(iso: string | null | undefined, tz: string): string {
  const at = iso ? Date.parse(iso) : NaN
  return Number.isNaN(at) ? '' : `${dateKeyIn(at, tz)}T${hhmm(wallMinutes(at, tz))}`
}
/** Value of a date-and-time field → instant (null = empty or not complete). */
export function fromZoneInput(v: string, tz: string): string | null {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/.exec(v)
  return m ? new Date(wallToUtc(m[1], Number(m[2]) * 60 + Number(m[3]), tz)).toISOString() : null
}

export function makeFormatters(locale: string, tz: string) {
  const safe = (o: Intl.DateTimeFormatOptions) => { try { return new Intl.DateTimeFormat(locale, { timeZone: tz, ...o }) } catch { return new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...o }) } }
  const time = safe({ hour: '2-digit', minute: '2-digit' })
  const dateTime = safe({ year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
  const full = safe({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })
  // Day keys are calendar dates: format them at noon UTC so no zone shifts the day.
  const dk = (o: Intl.DateTimeFormatOptions) => { try { return new Intl.DateTimeFormat(locale, { timeZone: 'UTC', ...o }) } catch { return new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...o }) } }
  const dayShort = dk({ weekday: 'short' })
  const dayNum = dk({ day: 'numeric' })
  const dayLong = dk({ weekday: 'long', day: 'numeric', month: 'long' })
  const dayMed = dk({ weekday: 'short', day: 'numeric', month: 'short' })
  const month = dk({ month: 'long', year: 'numeric' })
  const hourFmt = dk({ hour: '2-digit', minute: '2-digit' })
  const at = (k: string) => new Date(k + 'T12:00:00Z')
  return {
    time: (iso: string | number) => time.format(new Date(iso)),
    dateTime: (iso: string | number) => dateTime.format(new Date(iso)),
    full: (iso: string | number) => full.format(new Date(iso)),
    dayShort: (k: string) => dayShort.format(at(k)),
    dayNum: (k: string) => dayNum.format(at(k)),
    dayLong: (k: string) => dayLong.format(at(k)),
    dayMed: (k: string) => dayMed.format(at(k)),
    month: (k: string) => month.format(at(k)),
    hour: (h: number) => hourFmt.format(new Date(Date.UTC(2026, 0, 1, h, 0))),
  }
}

export function money(amount: number, currency: string, locale: string) {
  try { return symbolOrder(new Intl.NumberFormat(locale, { style: 'currency', currency, maximumFractionDigits: amount % 1 ? 2 : 0 }).format(amount)) } catch { return `${amount} ${currency}` }
}
