// Plan columns of governance (migration 241) — no imports, shared by the
// admin plan API and the admin plan editor.
export const GOV_PLAN_FEATURES = [
  'allow_record_scopes', 'allow_audit_log', 'allow_audit_export', 'allow_privacy_center',
  'allow_login_security', 'allow_sso', 'allow_backups', 'allow_retention_policies', 'allow_agency_mode',
] as const
export const GOV_PLAN_LIMITS = ['max_linked_workspaces'] as const
export type GovPlanFeature = (typeof GOV_PLAN_FEATURES)[number]
export type GovPlanLimit = (typeof GOV_PLAN_LIMITS)[number]
export const GOV_PLAN_FIELDS = [...GOV_PLAN_FEATURES, ...GOV_PLAN_LIMITS] as const
