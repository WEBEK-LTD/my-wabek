// Plan features of the customers / tasks part of the CRM, read from a plans row
// (no server imports: also used by /api/billing/plan-features). Columns come
// from migration 110 (allow_crm itself from 100); until 110 is applied a plan
// has none of them, so the tier defaults below apply (by plan name, like
// migration 110 sets them; other / custom plans get everything).

import { planCodeOf } from '../plan-codes'

export interface CrmPlanFeatures {
  /** Customers / tasks / notes (Starter+); also needs the plan's allow_crm (migration 100). */
  allow_crm_customers: boolean
  allow_crm_dedupe: boolean
  allow_lead_scoring: boolean
  /** -1 = unlimited */
  max_crm_custom_fields: number
  /** -1 = unlimited */
  max_crm_saved_views: number
}

const TIER_DEFAULTS: Record<string, CrmPlanFeatures> = {
  free:     { allow_crm_customers: false, allow_crm_dedupe: false, allow_lead_scoring: false, max_crm_custom_fields: 0, max_crm_saved_views: 0 },
  starter:  { allow_crm_customers: true, allow_crm_dedupe: false, allow_lead_scoring: false, max_crm_custom_fields: 10, max_crm_saved_views: 5 },
  pro:      { allow_crm_customers: true, allow_crm_dedupe: true, allow_lead_scoring: true, max_crm_custom_fields: 50, max_crm_saved_views: 25 },
  business: { allow_crm_customers: true, allow_crm_dedupe: true, allow_lead_scoring: true, max_crm_custom_fields: -1, max_crm_saved_views: -1 },
}
const ALL: CrmPlanFeatures = { allow_crm_customers: true, allow_crm_dedupe: true, allow_lead_scoring: true, max_crm_custom_fields: -1, max_crm_saved_views: -1 }
export const NO_CRM: CrmPlanFeatures = TIER_DEFAULTS.free

const intOr = (v: unknown, def: number) => {
  if (v === null || v === undefined || v === '') return def
  const n = parseInt(String(v), 10)
  return Number.isFinite(n) ? (n < 0 ? -1 : n) : def
}

export function crmPlanFeatures(plan: Record<string, unknown> | null | undefined): CrmPlanFeatures {
  if (!plan) return ALL // no plan catalogue configured: nothing to gate on (same as checkPlanFeature)
  const def = TIER_DEFAULTS[planCodeOf(plan)] || ALL
  const flag = (k: keyof CrmPlanFeatures) => (typeof plan[k] === 'boolean' ? (plan[k] as boolean) : (def[k] as boolean))
  // allow_crm (migration 100) switches the whole CRM; allow_crm_customers (110) these features.
  const allowCrm = plan.allow_crm !== false && flag('allow_crm_customers')
  return {
    allow_crm_customers: allowCrm,
    // Never more than the CRM itself.
    allow_crm_dedupe: allowCrm && flag('allow_crm_dedupe'),
    allow_lead_scoring: allowCrm && flag('allow_lead_scoring'),
    max_crm_custom_fields: allowCrm ? intOr(plan.max_crm_custom_fields, def.max_crm_custom_fields) : 0,
    max_crm_saved_views: allowCrm ? intOr(plan.max_crm_saved_views, def.max_crm_saved_views) : 0,
  }
}

/** Whether `current` items may grow by one under `max` (-1 = unlimited). */
export const underLimit = (current: number, max: number) => max < 0 || current < max
