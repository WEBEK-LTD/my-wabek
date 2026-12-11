// Plan columns of CRM automation (migration 190) — no imports: shared by the
// admin plan API, the admin plan editor, the plan-features endpoint and the
// server checks.
export const AUTO_PLAN_FEATURES = [
  'allow_deal_automation', 'allow_lead_assignment', 'allow_noreply_alerts',
  'allow_sequences', 'allow_routing_rules', 'allow_shifts', 'allow_team_chat',
] as const
export const AUTO_PLAN_LIMITS = ['max_automation_rules', 'max_sequences'] as const
export type AutoPlanFeature = (typeof AUTO_PLAN_FEATURES)[number]
export type AutoPlanLimit = (typeof AUTO_PLAN_LIMITS)[number]
export const AUTO_PLAN_FIELDS = [...AUTO_PLAN_FEATURES, ...AUTO_PLAN_LIMITS] as const

export type AutomationPlan = Record<AutoPlanFeature, boolean> & Record<AutoPlanLimit, number>

/**
 * Plan row → automation features. Before migration 190 the columns do not
 * exist: everything is off (explicit `true` only), limits 0. -1 = unlimited.
 */
export function automationPlanFrom(plan: Record<string, unknown> | null | undefined): AutomationPlan {
  const p = plan || {}
  const out = {} as AutomationPlan
  for (const k of AUTO_PLAN_FEATURES) out[k] = p[k] === true
  for (const k of AUTO_PLAN_LIMITS) {
    const n = typeof p[k] === 'number' ? (p[k] as number) : Number(p[k])
    out[k] = Number.isFinite(n) ? Math.max(-1, Math.trunc(n)) : 0
  }
  return out
}

/** Whether `current` + `adding` stays within `limit` (-1 = unlimited). */
export function withinLimit(limit: number, current: number, adding = 1): boolean {
  return limit < 0 || current + adding <= limit
}
