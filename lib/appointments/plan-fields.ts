// Plan columns of CRM scheduling (migration 170) — no imports, shared by the
// admin plan API and the admin plan editor.
export const APPT_PLAN_FEATURES = [
  'allow_appointments', 'allow_booking_deposits', 'allow_queue', 'allow_events', 'allow_google_calendar_sync',
] as const
export const APPT_PLAN_LIMITS = ['max_booking_staff', 'max_queue_lines', 'max_events_month'] as const
export type ApptPlanFeature = (typeof APPT_PLAN_FEATURES)[number]
export type ApptPlanLimit = (typeof APPT_PLAN_LIMITS)[number]
export const APPT_PLAN_FIELDS = [...APPT_PLAN_FEATURES, ...APPT_PLAN_LIMITS] as const
