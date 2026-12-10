// Plan gating for the growth features (plan columns from migration 186).
// Booleans must be explicitly true (a plan without the column gets nothing);
// limits: -1 = unlimited, 0 = none, > 0 = cap. A sub-account / team member
// uses the owner's plan (getUserPlanOrThrow).
import type { NextApiResponse } from 'next'
import { getUserPlanOrThrow } from '@/lib/middleware'

export const GROWTH_FEATURES = [
  'allow_quotes', 'allow_loyalty', 'allow_referrals', 'allow_review_requests', 'allow_auto_campaigns', 'allow_cart_recovery',
] as const
export type GrowthFeature = (typeof GROWTH_FEATURES)[number]
export const GROWTH_LIMITS = ['max_quotes_month', 'max_coupons', 'max_cart_reminders'] as const
export type GrowthLimit = (typeof GROWTH_LIMITS)[number]

export interface GrowthPlan {
  features: Record<GrowthFeature, boolean>
  limits: Record<GrowthLimit, number>
}

const toInt = (v: unknown): number => {
  const x = parseInt(String(v ?? '0'), 10)
  return Number.isFinite(x) ? x : 0
}

export function growthPlanFrom(plan: Record<string, unknown> | null): GrowthPlan {
  const features = Object.fromEntries(GROWTH_FEATURES.map(f => [f, plan?.[f] === true])) as Record<GrowthFeature, boolean>
  const limits = Object.fromEntries(GROWTH_LIMITS.map(l => [l, toInt(plan?.[l])])) as Record<GrowthLimit, number>
  return { features, limits }
}

/** Throws on database errors (callers fail closed). */
export async function getGrowthPlan(userId: string): Promise<GrowthPlan> {
  return growthPlanFrom(await getUserPlanOrThrow(userId))
}

export const PLAN_FEATURE_ERROR = (feature: GrowthFeature) => ({
  error: 'Your plan does not include this feature. Upgrade to Pro to use it.',
  code: 'plan_feature',
  feature,
  upgrade_required: true,
})

/** 403 + false when the plan lacks `feature` (or the plan cannot be read). */
export async function requireGrowthFeature(res: NextApiResponse, userId: string, feature: GrowthFeature): Promise<GrowthPlan | null> {
  try {
    const plan = await getGrowthPlan(userId)
    if (!plan.features[feature]) { res.status(403).json(PLAN_FEATURE_ERROR(feature)); return null }
    return plan
  } catch (e) {
    console.error('[growth/plan] plan lookup failed — denying:', (e as Error)?.message)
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

/** Background jobs: the feature is on for the account (false on errors). */
export async function hasGrowthFeature(userId: string, feature: GrowthFeature): Promise<boolean> {
  try { return (await getGrowthPlan(userId)).features[feature] } catch { return false }
}
