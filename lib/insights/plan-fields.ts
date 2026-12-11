// Plan columns of CRM insights & B2B (migration 239) — no imports, shared by
// the server (lib/insights/plan.ts, admin plan API) and the admin plan editor.
export const IB_PLAN_FEATURES = [
  'allow_churn_forecast', 'allow_rfm', 'allow_photo_reco', 'allow_companies', 'allow_branches', 'allow_custom_objects',
] as const
export const IB_PLAN_LIMITS = ['max_photo_reco_month', 'max_companies', 'max_branches', 'max_custom_objects'] as const
export type IbPlanFeature = (typeof IB_PLAN_FEATURES)[number]
export type IbPlanLimit = (typeof IB_PLAN_LIMITS)[number]
export const IB_PLAN_FIELDS = [...IB_PLAN_FEATURES, ...IB_PLAN_LIMITS] as const
