// CRM plan gating (server-side only).
//
// Plan columns (migration 100_crm_core.sql), read from the plan that applies to
// the account (lib/middleware getUserPlanOrThrow: a sub-account uses its
// owner's plan; no / expired plan → Free):
//
//   allow_crm       CRM pages, dashboard API and inbox panel     default tier: Free+
//   max_pipelines   pipelines per account (-1 = unlimited)       Free 1 · Starter 2 · Pro 10 · Business -1
//   max_open_deals  open deals at a time (-1 = unlimited)        Free 10 · Starter 250 · Pro 5000 · Business -1
//   allow_crm_api   /api/v1/crm/* REST API and deal.* webhooks   Pro, Business
//
// Won / lost deals never count against max_open_deals. Before the migration
// runs (columns missing) the Starter values apply, so nothing is unlimited by
// accident. Fails closed: a DB error refuses CRM writes.
import { getUserPlanOrThrow } from '@/lib/middleware'
import { supabaseAdmin } from '@/lib/supabase'
import { planLimit } from './logic'
import type { CrmLimits, CrmUsage } from './types'

const STARTER_FALLBACK: CrmLimits = { allowCrm: true, allowApi: false, maxPipelines: 2, maxOpenDeals: 250 }

/** CRM limits from a plan row (exported for tests / the billing page). */
export function crmLimitsFromPlan(plan: Record<string, unknown> | null): CrmLimits {
  if (!plan) return { allowCrm: true, allowApi: true, maxPipelines: -1, maxOpenDeals: -1 } // no Free plan configured → don't block
  return {
    allowCrm: typeof plan.allow_crm === 'boolean' ? plan.allow_crm : STARTER_FALLBACK.allowCrm,
    allowApi: typeof plan.allow_crm_api === 'boolean' ? plan.allow_crm_api : STARTER_FALLBACK.allowApi,
    maxPipelines: planLimit(plan.max_pipelines, STARTER_FALLBACK.maxPipelines),
    maxOpenDeals: planLimit(plan.max_open_deals, STARTER_FALLBACK.maxOpenDeals),
  }
}

const cache = new Map<string, { limits: CrmLimits; exp: number }>()
const TTL_MS = 30_000

/** Throws on DB errors (callers enforcing a limit must fail closed). */
export async function getCrmLimits(ownerId: string): Promise<CrmLimits> {
  const hit = cache.get(ownerId)
  if (hit && hit.exp > Date.now()) return hit.limits
  const plan = await getUserPlanOrThrow(ownerId)
  const limits = crmLimitsFromPlan(plan)
  cache.set(ownerId, { limits, exp: Date.now() + TTL_MS })
  if (cache.size > 5000) { const now = Date.now(); cache.forEach((v, k) => { if (v.exp < now) cache.delete(k) }) }
  return limits
}

/** Best-effort read (webhook gating): false on errors. */
export async function crmApiAllowed(ownerId: string): Promise<boolean> {
  try { const l = await getCrmLimits(ownerId); return l.allowCrm && l.allowApi } catch { return false }
}

export async function getCrmUsage(ownerId: string): Promise<CrmUsage> {
  const db = supabaseAdmin()
  const [p, d] = await Promise.all([
    db.from('crm_pipelines').select('id', { count: 'exact', head: true }).eq('user_id', ownerId),
    db.from('crm_deals').select('id', { count: 'exact', head: true }).eq('user_id', ownerId).eq('status', 'open'),
  ])
  if (p.error) throw p.error
  if (d.error) throw d.error
  return { pipelines: p.count || 0, openDeals: d.count || 0 }
}
