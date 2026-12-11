// Plan gating for onboarding / lead capture / chat widget / WhatsApp Flows
// (plan columns from migration 213). Booleans must be explicitly true (a plan
// without the column gets nothing); limits: -1 = unlimited, 0 = none, > 0 = cap.
// A sub-account / team member uses the owner's plan (getUserPlanOrThrow).
import type { NextApiResponse } from 'next'
import { getUserPlanOrThrow } from '@/lib/middleware'
import { ONBOARDING_PLAN_FEATURES, ONBOARDING_PLAN_LIMITS, type OnboardingPlanFeature, type OnboardingPlanLimit } from './plan-fields'

export interface OnboardingPlan {
  features: Record<OnboardingPlanFeature, boolean>
  limits: Record<OnboardingPlanLimit, number>
}

const toInt = (v: unknown): number => {
  const x = parseInt(String(v ?? '0'), 10)
  return Number.isFinite(x) ? x : 0
}

export function onboardingPlanFrom(plan: Record<string, unknown> | null): OnboardingPlan {
  const features = Object.fromEntries(ONBOARDING_PLAN_FEATURES.map(f => [f, plan?.[f] === true])) as Record<OnboardingPlanFeature, boolean>
  // Industry templates are on every tier, including accounts without a plan.
  if (!plan) features.allow_industry_templates = true
  const limits = Object.fromEntries(ONBOARDING_PLAN_LIMITS.map(l => [l, toInt(plan?.[l])])) as Record<OnboardingPlanLimit, number>
  return { features, limits }
}

/** Throws on database errors (callers fail closed). */
export async function getOnboardingPlan(userId: string): Promise<OnboardingPlan> {
  return onboardingPlanFrom(await getUserPlanOrThrow(userId))
}

export const PLAN_FEATURE_ERROR = (feature: OnboardingPlanFeature) => ({
  error: 'Your plan does not include this feature. Upgrade your plan to use it.',
  code: 'plan_feature',
  feature,
  upgrade_required: true,
})

/** 403 + null when the plan lacks `feature` (503 when the plan cannot be read). */
export async function requireOnboardingFeature(res: NextApiResponse, userId: string, feature: OnboardingPlanFeature): Promise<OnboardingPlan | null> {
  try {
    const plan = await getOnboardingPlan(userId)
    if (!plan.features[feature]) { res.status(403).json(PLAN_FEATURE_ERROR(feature)); return null }
    return plan
  } catch (e) {
    console.error('[onboarding/plan] plan lookup failed — denying:', (e as Error)?.message)
    res.status(503).json({ error: 'Could not check your plan, please try again.', code: 'plan_unavailable' })
    return null
  }
}

/** Whether a limit allows one more (count = current usage). */
export function underLimit(limit: number, count: number): boolean {
  if (limit < 0) return true
  if (limit === 0) return false
  return count < limit
}

/** Background / public paths: the feature is on for the account (false on errors). */
export async function hasOnboardingFeature(userId: string, feature: OnboardingPlanFeature): Promise<boolean> {
  try { return (await getOnboardingPlan(userId)).features[feature] } catch { return false }
}
