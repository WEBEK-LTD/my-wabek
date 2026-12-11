// Plan column of message logs (migration 377) — no imports, shared by the admin
// plan API and the admin plan editor.
export const LOGS_PLAN_FEATURES = ['allow_message_logs'] as const
export const LOGS_PLAN_LIMITS = [] as const
export type LogsPlanFeature = (typeof LOGS_PLAN_FEATURES)[number]
export const LOGS_PLAN_FIELDS = [...LOGS_PLAN_FEATURES] as const
