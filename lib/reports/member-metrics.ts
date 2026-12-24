// Per-member metric samples with the reports' own definitions (crm/gaps #8),
// for other areas that rank people (field-team challenges). Server-only; the
// pure part is ./core/member-metrics.ts samplesFromDeals.
//
//   deals_won → won deals closed in [from, to), one sample per deal, credited
//               to the deal owner (no owner = the account owner) — as in
//               sales goals (lib/reports/goals-server.ts goalActuals)
//   revenue   → value of those deals in one currency (no conversion: the
//               caller names the currency; without one → null)
// Any other metric → null (the caller computes it itself).
import { selectAll, type DB } from './server'
import { SHARED_METRICS, samplesFromDeals, type DealLite, type SharedMetric } from './core/member-metrics'

export async function memberMetricSamples(db: DB, p: { ownerId: string; metric: string; from: string; to: string; members: string[]; currency?: string | null }): Promise<{ member: string; value: number }[] | null> {
  if (!(SHARED_METRICS as readonly string[]).includes(p.metric)) return null
  const metric = p.metric as SharedMetric
  if (metric === 'revenue' && !p.currency) return null
  let q = db.from('crm_deals').select('owner_member_id, value, currency').eq('user_id', p.ownerId).eq('status', 'won').gte('closed_at', p.from).lt('closed_at', p.to).order('id')
  if (metric === 'revenue') q = q.eq('currency', p.currency!)
  const deals = await selectAll<DealLite>(q, 20000)
  return samplesFromDeals(deals, metric, p.ownerId, p.members, p.currency || null)
}
