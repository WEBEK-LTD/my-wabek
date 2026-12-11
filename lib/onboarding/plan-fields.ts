// Plan columns of onboarding, lead capture, the website chat widget and
// WhatsApp Flows (migration 213) — no imports, shared by the server, the admin
// plan API, the admin plan editor and the public pricing comparison.
export const ONBOARDING_PLAN_FEATURES = [
  'allow_industry_templates', 'allow_lead_forms', 'allow_wa_button', 'allow_chat_widget', 'allow_wa_flows',
] as const
export const ONBOARDING_PLAN_LIMITS = ['max_lead_forms', 'max_wa_flows'] as const
export type OnboardingPlanFeature = (typeof ONBOARDING_PLAN_FEATURES)[number]
export type OnboardingPlanLimit = (typeof ONBOARDING_PLAN_LIMITS)[number]
export const ONBOARDING_PLAN_FIELDS = [...ONBOARDING_PLAN_FEATURES, ...ONBOARDING_PLAN_LIMITS] as const
