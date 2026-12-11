// Plan access for journeys (#114), the sandbox (#125) and landing pages (#115).
// Booleans count only when explicitly true (custom plans get nothing by accident).
import { getUserPlanOrThrow } from '@/lib/middleware'

export interface JourneyAccess {
  journeys: boolean
  sandbox: boolean
  landing: boolean
  /** -1 = unlimited, 0 = none. */
  maxJourneys: number
  maxEnrolmentsMonth: number
  maxTestSendsDay: number
  maxLandingPages: number
}

const num = (v: unknown, d: number) => { const n = parseInt(String(v ?? ''), 10); return Number.isFinite(n) ? n : d }

/** Pure: access from a plan row (null = no plan configured at all → not limited). */
export function journeyAccessFrom(plan: Record<string, unknown> | null): JourneyAccess {
  if (!plan) return { journeys: true, sandbox: true, landing: true, maxJourneys: -1, maxEnrolmentsMonth: -1, maxTestSendsDay: 100, maxLandingPages: -1 }
  return {
    journeys: plan.allow_journeys === true,
    sandbox: plan.allow_flow_sandbox === true,
    landing: plan.allow_landing_pages === true,
    maxJourneys: num(plan.max_journeys, 0),
    maxEnrolmentsMonth: num(plan.max_journey_enrolments_month, 0),
    maxTestSendsDay: num(plan.max_test_sends_day, 0),
    maxLandingPages: num(plan.max_landing_pages, 0),
  }
}

export async function journeyAccess(userId: string): Promise<JourneyAccess> {
  return journeyAccessFrom((await getUserPlanOrThrow(userId)) as Record<string, unknown> | null)
}

/** Features for /api/billing/plan-features (unknown before migration 282 → locked). */
export function journeyPlanFeatures(plan: Record<string, unknown> | null): Record<string, boolean | number> {
  const a = plan ? journeyAccessFrom(plan) : journeyAccessFrom({})
  return {
    allow_journeys: a.journeys, allow_flow_sandbox: a.sandbox, allow_landing_pages: a.landing,
    max_journeys: a.maxJourneys, max_journey_enrolments_month: a.maxEnrolmentsMonth,
    max_test_sends_day: a.maxTestSendsDay, max_landing_pages: a.maxLandingPages,
  }
}

/** -1 = unlimited. */
export const underLimit = (limit: number, current: number) => limit < 0 || current < limit
