// Plan columns of the white-label mobile app (migration 320) — no imports,
// shared by the admin plan API and the admin plan editor.
export const BRAND_APP_PLAN_FEATURES = ['allow_branded_app'] as const
export const BRAND_APP_PLAN_LIMITS = ['max_branded_apps'] as const
export type BrandAppPlanFeature = (typeof BRAND_APP_PLAN_FEATURES)[number]
export type BrandAppPlanLimit = (typeof BRAND_APP_PLAN_LIMITS)[number]
export const BRAND_APP_PLAN_FIELDS = [...BRAND_APP_PLAN_FEATURES, ...BRAND_APP_PLAN_LIMITS] as const
