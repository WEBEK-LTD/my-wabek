// Plan columns of CRM voice & video (migration 310) — no imports, shared by the
// admin plan API and the admin plan editor.
export const VV_PLAN_FEATURES = ['allow_voice_bot', 'allow_ai_videos'] as const
export const VV_PLAN_LIMITS = ['max_voice_numbers', 'max_voice_minutes_month', 'max_ai_videos_month'] as const
export type VvPlanFeature = (typeof VV_PLAN_FEATURES)[number]
export type VvPlanLimit = (typeof VV_PLAN_LIMITS)[number]
export const VV_PLAN_FIELDS = [...VV_PLAN_FEATURES, ...VV_PLAN_LIMITS] as const
