// Best send time per contact (#44) and A/B test helpers (#45). Pure.

/** Hour (0–23, UTC) when a contact usually writes, from a 24-bucket histogram of their inbound messages. */
export function bestHour(hist: number[], minSamples = 3): number | null {
  const h = Array.from({ length: 24 }, (_, i) => Math.max(0, Number(hist[i]) || 0))
  const total = h.reduce((a, b) => a + b, 0)
  if (total < minSamples) return null
  let best = -1, bestScore = -1
  for (let i = 0; i < 24; i++) {
    // Circular smoothing: neighbours count half.
    const s = h[i] + 0.5 * (h[(i + 23) % 24] + h[(i + 1) % 24])
    if (s > bestScore) { bestScore = s; best = i }
  }
  return best
}

/**
 * When to message a contact whose best hour (UTC) is `hour`: now when we are
 * within the hour (or up to `toleranceMin` before it), else the next start of that hour.
 */
export function nextBestTime(hour: number | null, now: Date = new Date(), toleranceMin = 30): Date | null {
  if (hour === null || hour === undefined) return null
  const t = now.getTime()
  const todayStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hour)
  for (const start of [todayStart - 86400000, todayStart, todayStart + 86400000]) {
    if (t >= start - toleranceMin * 60000 && t < start + 3600000) return null // send now
    if (start > t) return new Date(start)
  }
  return new Date(todayStart + 86400000)
}

export type Variant = 'A' | 'B'
export type AbMetric = 'reply' | 'click'

/** Size of the test group (both variants together) for an audience. At least 2 when the audience allows it. */
export function abTestSize(total: number, pct: number): number {
  const p = Math.max(2, Math.min(50, Math.round(pct)))
  if (total < 4) return total
  return Math.max(2, Math.min(total, Math.round((total * p) / 100)))
}

/** Variant for the n-th (0-based) contact of the test group: alternating keeps both halves equal. */
export const abVariantFor = (index: number): Variant => (index % 2 === 0 ? 'A' : 'B')

export interface VariantStats { sent: number; replies: number; clicks: number }

export function abRate(s: VariantStats, metric: AbMetric): number {
  return s.sent > 0 ? (metric === 'click' ? s.clicks : s.replies) / s.sent : 0
}

/**
 * Winner by the chosen rate (ties → A, the original message). Without a single
 * click the replies decide: `metric` is the rate that was used. `confidence`
 * is the one-sided two-proportion z-test confidence that the winner is
 * really better (0–1), shown to the owner as a hint.
 */
export function abWinner(a: VariantStats, b: VariantStats, chosen: AbMetric): { winner: Variant; metric: AbMetric; rateA: number; rateB: number; confidence: number } {
  const metric = chosen === 'click' && a.clicks + b.clicks === 0 ? 'reply' : chosen
  const rateA = abRate(a, metric), rateB = abRate(b, metric)
  const winner: Variant = rateB > rateA ? 'B' : 'A'
  const n1 = a.sent, n2 = b.sent
  let confidence = 0
  if (n1 > 0 && n2 > 0) {
    const p = ((metric === 'click' ? a.clicks + b.clicks : a.replies + b.replies)) / (n1 + n2)
    const se = Math.sqrt(p * (1 - p) * (1 / n1 + 1 / n2))
    if (se > 0) confidence = normCdf(Math.abs(rateA - rateB) / se)
  }
  return { winner, metric, rateA, rateB, confidence: Math.round(confidence * 1000) / 1000 }
}

function normCdf(z: number): number {
  // Abramowitz–Stegun approximation.
  const t = 1 / (1 + 0.2316419 * z)
  const d = 0.3989423 * Math.exp((-z * z) / 2)
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))))
  return 1 - p
}
