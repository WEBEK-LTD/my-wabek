// Plan columns of the platform-growth features (migration 295) — no imports,
// shared by the server (lib/platform-growth/plan.ts, admin plan API) and the
// admin plan editor.
export const PG_PLAN_FEATURES = ['allow_marketplace', 'allow_savings_widget', 'allow_academy'] as const
export const PG_PLAN_LIMITS = ['max_marketplace_installs'] as const
export type PgPlanFeature = (typeof PG_PLAN_FEATURES)[number]
export type PgPlanLimit = (typeof PG_PLAN_LIMITS)[number]
export const PG_PLAN_FIELDS = [...PG_PLAN_FEATURES, ...PG_PLAN_LIMITS] as const
