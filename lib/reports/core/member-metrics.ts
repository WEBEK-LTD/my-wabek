// Per-member metric samples (crm/gaps #8) — PURE part. See ../member-metrics.ts.

export type SharedMetric = 'deals_won' | 'revenue'
export const SHARED_METRICS: readonly SharedMetric[] = ['deals_won', 'revenue']

export interface DealLite { owner_member_id: string | null; value: number | string | null; currency: string | null }

export function samplesFromDeals(deals: DealLite[], metric: SharedMetric, ownerId: string, members: string[], currency: string | null): { member: string; value: number }[] {
  const allowed = new Set(members)
  const out: { member: string; value: number }[] = []
  for (const d of deals) {
    if (metric === 'revenue' && (!currency || d.currency !== currency)) continue
    const member = d.owner_member_id || ownerId
    if (!allowed.has(member)) continue
    out.push({ member, value: metric === 'revenue' ? Number(d.value) || 0 : 1 })
  }
  return out
}
