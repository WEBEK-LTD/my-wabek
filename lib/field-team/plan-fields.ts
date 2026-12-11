// Plan columns of the field-team features (migration 305) — no imports,
// shared by the admin plan API and the admin plan editor.
export const FIELD_PLAN_FEATURES = [
  'allow_business_cards', 'allow_kiosk', 'allow_warranty_labels', 'allow_field_map', 'allow_team_challenges',
] as const
export const FIELD_PLAN_LIMITS = [
  'max_business_cards', 'max_kiosk_devices', 'max_warranty_serials_month', 'max_geocodes_month', 'max_active_challenges',
] as const
export type FieldPlanFeature = (typeof FIELD_PLAN_FEATURES)[number]
export type FieldPlanLimit = (typeof FIELD_PLAN_LIMITS)[number]
export const FIELD_PLAN_FIELDS = [...FIELD_PLAN_FEATURES, ...FIELD_PLAN_LIMITS] as const
