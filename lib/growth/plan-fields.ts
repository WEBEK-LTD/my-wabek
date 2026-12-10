// Plan columns of the CRM growth features (migration 186) — no imports, shared
// by the server (lib/growth/plan.ts, admin plan API) and the admin plan editor.
export const GROWTH_FEATURES = [
  'allow_quotes', 'allow_loyalty', 'allow_referrals', 'allow_review_requests', 'allow_auto_campaigns', 'allow_cart_recovery',
] as const
export const GROWTH_LIMITS = ['max_quotes_month', 'max_coupons', 'max_cart_reminders'] as const
export type GrowthFeature = (typeof GROWTH_FEATURES)[number]
export type GrowthLimit = (typeof GROWTH_LIMITS)[number]
export const GROWTH_PLAN_FIELDS = [...GROWTH_FEATURES, ...GROWTH_LIMITS] as const
