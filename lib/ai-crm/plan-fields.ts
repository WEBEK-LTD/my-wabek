// Plan columns of the CRM AI features (migration 220) — no imports, shared by
// the admin plan API, the admin plan editor and lib/ai-crm/server.ts.
export const AI_PLAN_FEATURES = [
  'allow_ai_agent', 'allow_ai_summary', 'allow_ai_auto_summary', 'allow_ai_extraction', 'allow_ai_sentiment',
  'allow_ai_transcription', 'allow_ai_translation', 'allow_ai_tone', 'allow_ai_coaching',
] as const
export const AI_PLAN_LIMITS = [
  'max_ai_agent_actions_month', 'max_ai_summaries_month', 'max_ai_extractions_month', 'max_ai_sentiment_month',
  'max_ai_transcriptions_month', 'max_ai_translations_month', 'max_ai_tone_builds_month', 'max_ai_coaching_month',
] as const
export type AiPlanFeature = (typeof AI_PLAN_FEATURES)[number]
export type AiPlanLimit = (typeof AI_PLAN_LIMITS)[number]
export const AI_PLAN_FIELDS = [...AI_PLAN_FEATURES, ...AI_PLAN_LIMITS] as const
