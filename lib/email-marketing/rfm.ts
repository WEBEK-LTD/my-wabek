// RFM (recency / frequency / monetary) buckets from commerce orders. PURE.
//
// Each contact with at least one paid order gets R, F, M scores 1–5 relative
// to the account's own customers (quintiles), then a named bucket:
//
//   champions    bought recently, often, and spend the most     R≥4, F≥4
//   loyal        buy often                                        F≥4 (R≥3)
//   potential    recent, a few orders                              R≥4, F 2–3
//   new          recent first order                                R≥4, F=1
//   at_risk      used to buy often / spend, not recently           R≤2, F≥3 or M≥4
//   hibernating  low recency, low frequency                        R=2..3
//   lost         longest since last order, one-off                  R=1
export const RFM_BUCKETS = ['champions', 'loyal', 'potential', 'new', 'at_risk', 'hibernating', 'lost'] as const
export type RfmBucket = (typeof RFM_BUCKETS)[number]

export interface RfmOrder { contact_id: string | null; total: number | string; created_at: string }
export interface RfmRow { contact_id: string; last_order_at: string; orders: number; spent: number; r: number; f: number; m: number; bucket: RfmBucket }

/** Score 1–5 by rank among the account's customers (lowest = 1, highest = 5). Ties share the higher score. */
export function quintile(value: number, sortedAsc: number[]): number {
  const n = sortedAsc.length
  if (!n) return 1
  let lo = 0, hi = n
  while (lo < hi) { const mid = (lo + hi) >> 1; if (sortedAsc[mid] <= value) lo = mid + 1; else hi = mid }
  if (n === 1) return 5
  return Math.min(5, Math.max(1, 1 + Math.round(((lo - 1) / (n - 1)) * 4)))
}

export function bucketFor(r: number, f: number, m: number): RfmBucket {
  if (r >= 4 && f >= 4) return 'champions'
  if (f >= 4 && r >= 3) return 'loyal'
  if (r >= 4 && f === 1) return 'new'
  if (r >= 4) return 'potential'
  if (r <= 2 && (f >= 3 || m >= 4)) return 'at_risk'
  if (r === 1) return 'lost'
  return 'hibernating'
}

/** RFM rows per contact. `now` is injectable for tests. */
export function computeRfm(orders: RfmOrder[], now: Date = new Date()): RfmRow[] {
  const by = new Map<string, { last: number; orders: number; spent: number }>()
  for (const o of orders) {
    if (!o.contact_id) continue
    const at = Date.parse(o.created_at)
    if (!Number.isFinite(at)) continue
    const cur = by.get(o.contact_id) || { last: 0, orders: 0, spent: 0 }
    cur.last = Math.max(cur.last, at)
    cur.orders += 1
    cur.spent += Number(o.total) || 0
    by.set(o.contact_id, cur)
  }
  const entries = Array.from(by.entries())
  // Recency: fewer days since the last order is better → score on negative days.
  const recency = entries.map(([, v]) => -Math.floor((now.getTime() - v.last) / 86400000)).sort((a, b) => a - b)
  const money = entries.map(([, v]) => v.spent).sort((a, b) => a - b)
  return entries.map(([id, v]) => {
    const r = quintile(-Math.floor((now.getTime() - v.last) / 86400000), recency)
    // Frequency uses absolute order counts so one-off buyers never look "frequent".
    const f = v.orders >= 5 ? 5 : v.orders >= 4 ? 4 : v.orders >= 3 ? 3 : v.orders === 2 ? 2 : 1
    const m = quintile(v.spent, money)
    return { contact_id: id, last_order_at: new Date(v.last).toISOString(), orders: v.orders, spent: Math.round(v.spent * 1000) / 1000, r, f, m, bucket: bucketFor(r, f, m) }
  })
}

export function countBuckets(rows: RfmRow[]): Record<RfmBucket, number> {
  const out = Object.fromEntries(RFM_BUCKETS.map(b => [b, 0])) as Record<RfmBucket, number>
  for (const r of rows) out[r.bucket]++
  return out
}
