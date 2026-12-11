// CRM insights — pure, explainable statistics (no server imports; shared by
// the server, the dashboard and the unit tests).
//
//  * RFM (#91): recency / frequency / monetary scores 1–5 by quintile among
//    the account's customers, mapped to named segments with fixed rules.
//  * CLV (#91): historical = revenue so far; predicted (12 months) =
//    average order value × expected orders in 12 months × chance to stay.
//  * Churn risk (#90): 0–100 points from listed drivers (overdue vs the
//    customer's own buying rhythm, fewer orders than before, fewer replies,
//    unresolved tickets, a low satisfaction score). Every driver is kept
//    with its points so the UI can say why.
//  * Revenue forecast (#90): next calendar month = weighted pipeline +
//    recurring subscription orders + run-rate of other orders, with an 80 %
//    band from the spread of past months and the pipeline's uncertainty.

/* ── Shared ───────────────────────────────────────────────────────────────── */

export const DAY_MS = 86_400_000
const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x))
const round2 = (x: number) => Math.round(x * 100) / 100
const num = (v: unknown): number => {
  const x = typeof v === 'number' ? v : parseFloat(String(v ?? ''))
  return Number.isFinite(x) ? x : 0
}

/* ── RFM ──────────────────────────────────────────────────────────────────── */

export const RFM_SEGMENTS = [
  'champions', 'loyal', 'potential_loyalists', 'new_customers', 'promising', 'need_attention',
  'about_to_sleep', 'at_risk', 'cant_lose', 'hibernating', 'lost',
] as const
export type RfmSegment = (typeof RFM_SEGMENTS)[number]
export const isRfmSegment = (v: unknown): v is RfmSegment => (RFM_SEGMENTS as readonly unknown[]).includes(v)

/** Suggested action per segment (dashboard copy keys use the same ids). */
export const SEGMENT_PRIORITY: Record<RfmSegment, number> = {
  cant_lose: 0, at_risk: 1, about_to_sleep: 2, need_attention: 3, champions: 4, loyal: 5,
  potential_loyalists: 6, new_customers: 7, promising: 8, hibernating: 9, lost: 10,
}

export interface RfmInput { id: string; recencyDays: number; orders: number; revenue: number }
export interface RfmScore { r: number; f: number; m: number; segment: RfmSegment }

/**
 * Score 1–5 by percentile rank among all values (ties share the score of
 * their first position). `higherIsBetter` false = small values get 5
 * (recency). A single customer gets 3.
 */
export function quintileScores(values: number[], higherIsBetter = true): number[] {
  const n = values.length
  if (!n) return []
  if (n === 1) return [3]
  const sorted = values.map((v, i) => ({ v, i })).sort((a, b) => (higherIsBetter ? a.v - b.v : b.v - a.v))
  const out = new Array<number>(n)
  let pos = 0
  while (pos < n) {
    let end = pos
    while (end + 1 < n && sorted[end + 1].v === sorted[pos].v) end++
    // Percentile rank of the first position of this value → 1..5
    const score = 1 + Math.round((pos / (n - 1)) * 4)
    for (let k = pos; k <= end; k++) out[sorted[k].i] = clamp(score, 1, 5)
    pos = end + 1
  }
  return out
}

/**
 * Segment from R and FM (= rounded mean of F and M). Rules, in order:
 *   R≥4 FM≥4 champions · R≤2 FM≥4 cant_lose · (R=3 FM≥3 | R≥4 FM=3) loyal
 *   R=5 FM=1 new_customers · R≥4 FM=2 potential_loyalists · R=4 FM=1 promising
 *   R=3 FM=2 need_attention · R=3 FM=1 about_to_sleep · R=2 FM 2–3 at_risk
 *   (R=2 FM=1 | R=1 FM 2–3) hibernating · R=1 FM=1 lost
 */
export function rfmSegment(r: number, f: number, m: number): RfmSegment {
  const fm = Math.round((f + m) / 2)
  if (r >= 4 && fm >= 4) return 'champions'
  if (r <= 2 && fm >= 4) return 'cant_lose'
  if ((r === 3 && fm >= 3) || (r >= 4 && fm === 3)) return 'loyal'
  if (r === 5 && fm <= 1) return 'new_customers'
  if (r >= 4 && fm === 2) return 'potential_loyalists'
  if (r === 4 && fm <= 1) return 'promising'
  if (r === 3 && fm === 2) return 'need_attention'
  if (r === 3) return 'about_to_sleep'
  if (r === 2 && fm >= 2) return 'at_risk'
  if (r === 1 && fm === 1) return 'lost'
  return 'hibernating'
}

export function scoreRfm(rows: RfmInput[]): Map<string, RfmScore> {
  const r = quintileScores(rows.map(x => x.recencyDays), false)
  const f = quintileScores(rows.map(x => x.orders), true)
  const m = quintileScores(rows.map(x => x.revenue), true)
  const out = new Map<string, RfmScore>()
  rows.forEach((x, i) => out.set(x.id, { r: r[i], f: f[i], m: m[i], segment: rfmSegment(r[i], f[i], m[i]) }))
  return out
}

/* ── Customer lifetime value ──────────────────────────────────────────────── */

export interface ClvInput {
  orders: number
  revenue: number
  firstOrderAt: number   // ms
  lastOrderAt: number    // ms
  churnRisk: number      // 0–100
  now: number            // ms
}
export interface ClvResult {
  historical: number
  predicted12m: number
  avgOrderValue: number
  ordersPerYear: number
  retention: number      // 0–1
}

/**
 * Historical CLV = revenue so far. Predicted 12-month CLV = average order
 * value × orders per year × retention, where orders per year come from the
 * customer's own rhythm (orders / months active, at least one month) and
 * retention = 1 − churn risk / 100. A one-order customer is assumed to buy
 * once more in a year at most (orders per year capped to 1 + observed rate).
 */
export function computeClv(i: ClvInput): ClvResult {
  const orders = Math.max(0, Math.floor(i.orders))
  const revenue = Math.max(0, num(i.revenue))
  const aov = orders ? revenue / orders : 0
  const activeDays = Math.max(30, (i.now - i.firstOrderAt) / DAY_MS)
  let perYear = orders ? (orders / activeDays) * 365 : 0
  if (orders === 1) perYear = Math.min(perYear, 1)
  perYear = Math.min(perYear, 52)
  const retention = clamp(1 - i.churnRisk / 100, 0, 1)
  return {
    historical: round2(revenue),
    predicted12m: round2(aov * perYear * retention),
    avgOrderValue: round2(aov),
    ordersPerYear: round2(perYear),
    retention: round2(retention),
  }
}

/* ── Churn risk ───────────────────────────────────────────────────────────── */

export const CHURN_DRIVERS = [
  'overdue', 'very_overdue', 'single_old_order', 'fewer_orders', 'replies_dropped', 'gone_quiet',
  'open_tickets', 'sla_breached', 'low_satisfaction', 'happy_customer', 'recent_order', 'active_chat',
] as const
export type ChurnDriverKey = (typeof CHURN_DRIVERS)[number]
export interface ChurnDriver { key: ChurnDriverKey; points: number; value?: number }

export interface ChurnInput {
  orders: number
  lastOrderAt: number | null   // ms
  avgGapDays: number | null    // average days between orders (orders ≥ 2)
  orders90: number             // orders in the last 90 days
  ordersPrev90: number         // orders in the 90 days before
  inbound30: number            // customer messages in the last 30 days
  inbound31to90: number        // customer messages in days 31–90
  lastInboundAt: number | null // ms
  openTickets: number
  breachedTickets: number
  survey: { kind: 'csat' | 'nps'; score: number } | null
  now: number
}

/** Expected days between two orders when the customer bought only once. */
export const DEFAULT_CYCLE_DAYS = 45

export const churnLevel = (score: number): 'low' | 'medium' | 'high' => (score >= 60 ? 'high' : score >= 35 ? 'medium' : 'low')

/**
 * 0–100 = base 10 + the points of each driver (listed, biggest first).
 *   overdue        days since last order > 1.5× the usual gap: +20 (> 3×: +40, very_overdue)
 *   single_old_order one order, older than DEFAULT_CYCLE_DAYS × 2: +15
 *   fewer_orders   orders in last 90 d < half of the 90 d before: +15
 *   replies_dropped messages in last 30 d < half the monthly rate of days 31–90: +10
 *   gone_quiet     wrote before but nothing in 60 days: +10
 *   open_tickets   +8 per unresolved ticket (max +16); sla_breached +6
 *   low_satisfaction CSAT ≤ 2 of 5 or NPS ≤ 6: +15
 *   happy_customer   CSAT ≥ 4 or NPS ≥ 9: −10
 *   recent_order   ordered within the usual gap: −10
 *   active_chat    wrote in the last 7 days: −5
 */
export function computeChurnRisk(i: ChurnInput): { score: number; level: 'low' | 'medium' | 'high'; drivers: ChurnDriver[] } {
  const drivers: ChurnDriver[] = []
  const add = (key: ChurnDriverKey, points: number, value?: number) => drivers.push(value === undefined ? { key, points } : { key, points, value })
  const daysSinceOrder = i.lastOrderAt ? Math.max(0, Math.floor((i.now - i.lastOrderAt) / DAY_MS)) : null
  const cycle = i.orders >= 2 && i.avgGapDays && i.avgGapDays > 0 ? Math.max(7, i.avgGapDays) : DEFAULT_CYCLE_DAYS

  if (daysSinceOrder !== null) {
    if (i.orders >= 2) {
      const ratio = daysSinceOrder / cycle
      if (ratio > 3) add('very_overdue', 40, daysSinceOrder)
      else if (ratio > 1.5) add('overdue', 20, daysSinceOrder)
      else if (ratio <= 1) add('recent_order', -10, daysSinceOrder)
    } else if (i.orders === 1) {
      if (daysSinceOrder > DEFAULT_CYCLE_DAYS * 2) add('single_old_order', 15, daysSinceOrder)
      else if (daysSinceOrder <= DEFAULT_CYCLE_DAYS) add('recent_order', -10, daysSinceOrder)
    }
  }
  if (i.ordersPrev90 >= 2 && i.orders90 < i.ordersPrev90 / 2) add('fewer_orders', 15, i.orders90)

  const monthlyBefore = i.inbound31to90 / 2
  if (monthlyBefore >= 2 && i.inbound30 < monthlyBefore / 2) add('replies_dropped', 10, i.inbound30)
  const daysSinceMsg = i.lastInboundAt ? (i.now - i.lastInboundAt) / DAY_MS : null
  if (daysSinceMsg !== null && daysSinceMsg > 60) add('gone_quiet', 10, Math.floor(daysSinceMsg))
  if (daysSinceMsg !== null && daysSinceMsg <= 7) add('active_chat', -5)

  if (i.openTickets > 0) add('open_tickets', Math.min(16, 8 * i.openTickets), i.openTickets)
  if (i.breachedTickets > 0) add('sla_breached', 6, i.breachedTickets)

  if (i.survey) {
    const low = i.survey.kind === 'nps' ? i.survey.score <= 6 : i.survey.score <= 2
    const high = i.survey.kind === 'nps' ? i.survey.score >= 9 : i.survey.score >= 4
    if (low) add('low_satisfaction', 15, i.survey.score)
    else if (high) add('happy_customer', -10, i.survey.score)
  }

  const score = Math.round(clamp(10 + drivers.reduce((s, d) => s + d.points, 0), 0, 100))
  drivers.sort((a, b) => Math.abs(b.points) - Math.abs(a.points))
  return { score, level: churnLevel(score), drivers }
}

/* ── Revenue forecast ─────────────────────────────────────────────────────── */

export interface ForecastDeal { value: number; probability: number; expectedClose: string | null }
export interface ForecastSubscription { amount: number; unit: 'day' | 'week' | 'month'; count: number; nextRunOn: string }
export interface ForecastInput {
  /** Non-recurring revenue of each past full month, oldest first (≤ 12). */
  monthlyRevenue: number[]
  deals: ForecastDeal[]
  subscriptions: ForecastSubscription[]
  /** First day (YYYY-MM-DD, UTC) of the month to forecast. */
  monthStart: string
}
export type ForecastDriverKey = 'run_rate' | 'pipeline' | 'recurring' | 'trend_up' | 'trend_down' | 'few_months' | 'undated_deals'
export interface ForecastResult {
  month: string
  total: number
  low: number
  high: number
  parts: { run_rate: number; pipeline: number; recurring: number }
  counts: { months: number; deals: number; undated_deals: number; subscriptions: number; renewals: number }
  /** -1…1 relative change of the last 3 months vs the 3 before (null = not enough data). */
  trend: number | null
  drivers: Array<{ key: ForecastDriverKey; value: number }>
}

const parseDay = (s: string): number | null => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s || '')
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : null
}

/** First day of the next month after `now` (UTC), as YYYY-MM-DD. */
export function nextMonthStart(now: Date): string {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1))
  return d.toISOString().slice(0, 10)
}

/** How many times a subscription runs in [from, to) (dates as ms, UTC). */
export function runsInWindow(s: Pick<ForecastSubscription, 'unit' | 'count' | 'nextRunOn'>, from: number, to: number): number {
  let t = parseDay(s.nextRunOn)
  if (t === null) return 0
  const step = Math.max(1, Math.floor(s.count))
  let n = 0
  for (let guard = 0; guard < 400 && t < to; guard++) {
    if (t >= from) n++
    const d: Date = new Date(t)
    if (s.unit === 'day') t += step * DAY_MS
    else if (s.unit === 'week') t += step * 7 * DAY_MS
    else t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + step, d.getUTCDate())
  }
  return n
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0)
const stdev = (xs: number[]) => {
  if (xs.length < 2) return 0
  const m = mean(xs)
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1))
}

/**
 * total = run_rate + pipeline + recurring
 *   run_rate  = mean of the last 3 full months (fewer when not available)
 *   pipeline  = Σ value × p of open deals expected to close by the end of
 *               the month (overdue ones included); undated deals are listed
 *               but not counted
 *   recurring = Σ amount × runs in the month of active subscriptions
 * 80 % band = total ± 1.28 × √(σ_runrate² + Σ value² p (1 − p)); with one
 * month of history σ is taken as 50 % of the run-rate, with none it is 0.
 */
export function forecastRevenue(i: ForecastInput): ForecastResult {
  const from = parseDay(i.monthStart) ?? 0
  const fromD = new Date(from)
  const to = Date.UTC(fromD.getUTCFullYear(), fromD.getUTCMonth() + 1, 1)
  const hist = i.monthlyRevenue.map(num).slice(-12)
  const last3 = hist.slice(-3)
  const runRate = mean(last3)
  const sigmaRun = hist.length >= 2 ? stdev(hist.slice(-6)) : hist.length === 1 ? runRate * 0.5 : 0

  let pipeline = 0
  let pipeVar = 0
  let dated = 0
  let undated = 0
  for (const d of i.deals) {
    const v = Math.max(0, num(d.value))
    const p = clamp(num(d.probability), 0, 100) / 100
    const close = d.expectedClose ? parseDay(d.expectedClose) : null
    if (close === null) { undated++; continue }
    if (close >= to) continue
    dated++
    pipeline += v * p
    pipeVar += v * v * p * (1 - p)
  }

  let recurring = 0
  let renewals = 0
  for (const s of i.subscriptions) {
    const runs = runsInWindow(s, from, to)
    renewals += runs
    recurring += Math.max(0, num(s.amount)) * runs
  }

  const total = runRate + pipeline + recurring
  const spread = 1.28 * Math.sqrt(sigmaRun ** 2 + pipeVar)
  let trend: number | null = null
  if (hist.length >= 6) {
    const prev = mean(hist.slice(-6, -3))
    trend = prev > 0 ? clamp((runRate - prev) / prev, -1, 1) : null
  }

  const drivers: ForecastResult['drivers'] = []
  if (runRate > 0) drivers.push({ key: 'run_rate', value: round2(runRate) })
  if (pipeline > 0) drivers.push({ key: 'pipeline', value: round2(pipeline) })
  if (recurring > 0) drivers.push({ key: 'recurring', value: round2(recurring) })
  if (trend !== null && trend >= 0.1) drivers.push({ key: 'trend_up', value: round2(trend * 100) })
  if (trend !== null && trend <= -0.1) drivers.push({ key: 'trend_down', value: round2(trend * 100) })
  if (hist.length < 3) drivers.push({ key: 'few_months', value: hist.length })
  if (undated > 0) drivers.push({ key: 'undated_deals', value: undated })

  return {
    month: i.monthStart,
    total: round2(total),
    low: round2(Math.max(0, total - spread)),
    high: round2(total + spread),
    parts: { run_rate: round2(runRate), pipeline: round2(pipeline), recurring: round2(recurring) },
    counts: { months: hist.length, deals: dated, undated_deals: undated, subscriptions: i.subscriptions.length, renewals },
    trend: trend === null ? null : round2(trend),
    drivers,
  }
}
