// Plan columns of own delivery (migration 260) — no imports, shared by the
// admin plan API and the admin plan editor.
export const DELIVERY_PLAN_FEATURES = ['allow_delivery'] as const
export const DELIVERY_PLAN_LIMITS = ['max_couriers'] as const
export type DeliveryPlanFeature = (typeof DELIVERY_PLAN_FEATURES)[number]
export type DeliveryPlanLimit = (typeof DELIVERY_PLAN_LIMITS)[number]
export const DELIVERY_PLAN_FIELDS = [...DELIVERY_PLAN_FEATURES, ...DELIVERY_PLAN_LIMITS] as const
