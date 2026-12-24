import type { QueryClient } from 'react-query'

/** Every answer that depends on the account's plan, asked again after the plan changed (gift, purchase, trial). */
const PLAN_KEYS = ['billing', 'billing-usage', 'plan-features', 'me', 'pg-trial-status', 'dashboard-stats', 'mkt-apps', 'reseller-profile', 'reseller-plans'] as const

export function refreshPlan(qc: QueryClient): Promise<unknown> {
  return Promise.all(PLAN_KEYS.map(k => qc.invalidateQueries(k)))
}
