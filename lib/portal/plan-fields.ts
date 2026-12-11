// Plan columns of the Chrome extension + customer portal (migration 270) —
// no imports, shared by the admin plan API and the admin plan editor.
export const EXT_PORTAL_PLAN_FEATURES = ['allow_chrome_extension', 'allow_customer_portal'] as const
export const EXT_PORTAL_PLAN_LIMITS = ['max_extension_devices'] as const
export type ExtPortalPlanFeature = (typeof EXT_PORTAL_PLAN_FEATURES)[number]
export type ExtPortalPlanLimit = (typeof EXT_PORTAL_PLAN_LIMITS)[number]
export const EXT_PORTAL_PLAN_FIELDS = [...EXT_PORTAL_PLAN_FEATURES, ...EXT_PORTAL_PLAN_LIMITS] as const
