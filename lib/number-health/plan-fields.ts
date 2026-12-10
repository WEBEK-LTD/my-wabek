// Plan columns of number health / send quality (migration 130) — no imports,
// shared by the admin plan API, the admin plan editor and server/access.ts.
export const NH_PLAN_FEATURES = [
  'allow_number_health', 'allow_warmup', 'allow_send_rules',
  'allow_template_assistant', 'allow_messaging_cost', 'allow_best_send_time', 'allow_ab_tests',
] as const
export const NH_PLAN_LIMITS = ['max_template_assists_month', 'max_warmup_numbers'] as const
export type NhPlanFeature = (typeof NH_PLAN_FEATURES)[number]
export type NhPlanLimit = (typeof NH_PLAN_LIMITS)[number]
export const NH_PLAN_FIELDS = [...NH_PLAN_FEATURES, ...NH_PLAN_LIMITS] as const
