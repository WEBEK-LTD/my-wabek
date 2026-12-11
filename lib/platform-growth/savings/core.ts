// "WABEK saved you" (#128) — pure formulas (unit tested in tests/platform-growth/savings.test.ts).
// Every metric carries the inputs of its formula so the widget can show it.

export const SAVINGS_METRICS = ['auto_replies', 'cod', 'carts', 'receipts', 'no_shows'] as const
export type SavingsMetric = (typeof SAVINGS_METRICS)[number]

export const DEFAULT_AVG_HANDLE_MINUTES = 3
export const MIN_AVG_HANDLE_MINUTES = 0.5
export const MAX_AVG_HANDLE_MINUTES = 120

export interface Money { currency: string; amount: number }

export interface AutoRepliesMetric { key: 'auto_replies'; replies: number; chatbot: number; ai: number; avg_minutes: number; hours: number }
export interface CodMetric { key: 'cod'; avoided: number; cancelled: number; no_answer: number; cost_per_failed: number; money_saved: number; currency: string }
export interface CartsMetric { key: 'carts'; recovered: number; revenue: Money[] }
export interface ReceiptsMetric { key: 'receipts'; matched: number; amount: Money[] }
export interface NoShowsMetric { key: 'no_shows'; kept: number; reminded: number; value: Money[] }
export type SavingsValue = AutoRepliesMetric | CodMetric | CartsMetric | ReceiptsMetric | NoShowsMetric

export interface SavingsSummary {
  month: string // YYYY-MM
  metrics: SavingsValue[]
  /** Metrics the account hid in its widget settings (still computed elsewhere). */
  hidden: SavingsMetric[]
}

const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0 }

export function clampAvgMinutes(v: unknown): number {
  const n = Number(v)
  if (!Number.isFinite(n)) return DEFAULT_AVG_HANDLE_MINUTES
  return Math.min(MAX_AVG_HANDLE_MINUTES, Math.max(MIN_AVG_HANDLE_MINUTES, Math.round(n * 100) / 100))
}

/** Hours saved = automated replies × average handling minutes ÷ 60 (one decimal). */
export function hoursSaved(replies: number, avgMinutes: number): number {
  return Math.round((Math.max(0, replies) * Math.max(0, avgMinutes) / 60) * 10) / 10
}

/** Amounts grouped by currency (empty currency kept as ''), largest first, zero sums dropped. */
export function sumByCurrency(rows: { currency?: string | null; amount: unknown }[]): Money[] {
  const m = new Map<string, number>()
  for (const r of rows) {
    const c = String(r.currency || '').toUpperCase().slice(0, 8)
    m.set(c, (m.get(c) || 0) + num(r.amount))
  }
  return Array.from(m.entries()).map(([currency, amount]) => ({ currency, amount: round2(amount) }))
    .filter(x => x.amount > 0).sort((a, b) => b.amount - a.amount)
}

/** Whether a metric has anything to show (metrics without data are hidden). */
export function hasData(m: SavingsValue): boolean {
  switch (m.key) {
    case 'auto_replies': return m.replies > 0
    case 'cod': return m.avoided > 0
    case 'carts': return m.recovered > 0
    case 'receipts': return m.matched > 0
    case 'no_shows': return m.kept > 0
  }
}

/** Appointment kept thanks to a reminder: reminded, then attended or confirmed by the customer. */
export function keptAfterReminder(a: { status: string; reminders_sent?: unknown[] | null; customer_confirmed_at?: string | null }): boolean {
  if (!Array.isArray(a.reminders_sent) || a.reminders_sent.length === 0) return false
  if (a.status === 'completed') return true
  return a.status === 'confirmed' && !!a.customer_confirmed_at
}

/** YYYY-MM of the month `back` months before `now`'s month in a time zone. */
export function monthKey(now: Date, back: number, tz: string): string {
  let y: number, m: number
  try {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit' }).formatToParts(now)
    y = Number(parts.find(p => p.type === 'year')?.value); m = Number(parts.find(p => p.type === 'month')?.value)
  } catch { y = now.getUTCFullYear(); m = now.getUTCMonth() + 1 }
  const idx = y * 12 + (m - 1) - back
  return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, '0')}`
}

/** Months back (0–5) from a YYYY-MM key; null when invalid or outside the last 6 months. */
export function monthsBackFor(key: unknown, now: Date, tz: string): number | null {
  if (typeof key !== 'string' || !/^\d{4}-\d{2}$/.test(key)) return null
  for (let b = 0; b < 6; b++) if (monthKey(now, b, tz) === key) return b
  return null
}

export function buildSummary(month: string, all: (SavingsValue | null)[], hidden: SavingsMetric[]): SavingsSummary {
  return { month, hidden, metrics: all.filter((m): m is SavingsValue => !!m && hasData(m) && !hidden.includes(m.key)) }
}

export function sanitizeHidden(v: unknown): SavingsMetric[] {
  if (!Array.isArray(v)) return []
  return Array.from(new Set(v.map(String).filter(x => (SAVINGS_METRICS as readonly string[]).includes(x)))) as SavingsMetric[]
}

export { round2 }
