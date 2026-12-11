// Plan columns of CRM journeys, the sandbox and landing pages (migration 282) —
// no imports, shared by the admin plan API and the admin plan editor.
export const JOURNEY_PLAN_FEATURES = ['allow_journeys', 'allow_flow_sandbox', 'allow_landing_pages'] as const
export const JOURNEY_PLAN_LIMITS = ['max_journeys', 'max_journey_enrolments_month', 'max_test_sends_day', 'max_landing_pages'] as const
export type JourneyPlanFeature = (typeof JOURNEY_PLAN_FEATURES)[number]
export type JourneyPlanLimit = (typeof JOURNEY_PLAN_LIMITS)[number]
export const JOURNEY_PLAN_FIELDS = [...JOURNEY_PLAN_FEATURES, ...JOURNEY_PLAN_LIMITS] as const
