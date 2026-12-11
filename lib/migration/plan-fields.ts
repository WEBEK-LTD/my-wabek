// Plan columns of the "we migrate you" service (migration 321) — no imports,
// shared by the admin plan API and the admin plan editor.
export const MIGRATION_PLAN_FEATURES = ['allow_migration_service'] as const
export const MIGRATION_PLAN_LIMITS = ['max_migration_projects'] as const
export type MigrationPlanFeature = (typeof MIGRATION_PLAN_FEATURES)[number]
export type MigrationPlanLimit = (typeof MIGRATION_PLAN_LIMITS)[number]
export const MIGRATION_PLAN_FIELDS = [...MIGRATION_PLAN_FEATURES, ...MIGRATION_PLAN_LIMITS] as const
