// How the limits of a plan are read, everywhere: enforcement, billing, pricing.
//   -1 (or any negative, or missing) → unlimited
//    0 → "not set" = unlimited, unless PLAN_LIMIT_ZERO=none (then none allowed)
// Limits that come with a feature flag (AI replies, deals, …) are not in this
// list: there a 0 always means "not included".
// Server only: the browser does not know PLAN_LIMIT_ZERO, so what it gets is
// already resolved (resolvePlanLimits).

export const BASE_LIMITS = [
  'max_messages_month', 'max_contacts', 'max_instances', 'max_campaigns', 'max_team_members',
  'max_chatbot_flows', 'max_quick_replies', 'max_segments', 'max_links',
] as const

type Plan = Record<string, unknown>

/** One plan limit: -1 = unlimited, 0 = none allowed, otherwise the number. */
export function planLimitValue(plan: Plan, column: string): number {
  const n = parseInt(String(plan[column] ?? '-1'), 10)
  if (!Number.isFinite(n) || n < 0) return -1
  if (n === 0) return process.env.PLAN_LIMIT_ZERO === 'none' ? 0 : -1
  return n
}

/** Sub-accounts follow their feature: 0 is unlimited with it, none without it. */
export function subAccountLimitValue(plan: Plan): number {
  if (plan.allow_sub_accounts === false) return 0
  const n = parseInt(String(plan.max_sub_accounts ?? '-1'), 10)
  if (!Number.isFinite(n) || n < 0) return -1
  return n === 0 ? (plan.allow_sub_accounts === true ? -1 : 0) : n
}

/** The plan with its limits as they are enforced, for everything that shows a plan. Columns the row does not have stay missing. */
export function resolvePlanLimits<P extends Plan>(plan: P): P {
  const out: Plan = { ...plan }
  for (const c of BASE_LIMITS) if (out[c] !== undefined && out[c] !== null) out[c] = planLimitValue(plan, c)
  if (out.max_sub_accounts !== undefined && out.max_sub_accounts !== null) out.max_sub_accounts = subAccountLimitValue(plan)
  return out as P
}
