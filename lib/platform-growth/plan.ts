// Plan gating for the platform-growth account features (plan columns from
// migration 295). Booleans must be explicitly true; limits: -1 = unlimited,
// 0 = none, > 0 = cap. A sub-account / team member uses the owner's plan
// (getUserPlanOrThrow). The affiliate program and the trial are platform
// programs, not plan features.
import type { NextApiResponse } from 'next'
import { getUserPlanOrThrow } from '@/lib/middleware'
import { PG_PLAN_FEATURES, PG_PLAN_LIMITS, type PgPlanFeature, type PgPlanLimit } from './plan-fields'

export interface PgPlan {
  features: Record<PgPlanFeature, boolean>
  limits: Record<PgPlanLimit, number>
}

const toInt = (v: unknown): number => {
  const x = parseInt(String(v ?? '0'), 10)
  return Number.isFinite(x) ? x : 0
}

export function pgPlanFrom(plan: Record<string, unknown> | null): PgPlan {
  const features = Object.fromEntries(PG_PLAN_FEATURES.map(f => [f, plan?.[f] === true])) as Record<PgPlanFeature, boolean>
  const limits = Object.fromEntries(PG_PLAN_LIMITS.map(l => [l, toInt(plan?.[l])])) as Record<PgPlanLimit, number>
  return { features, limits }
}

/** Throws on database errors (callers fail closed). */
export async function getPgPlan(userId: string): Promise<PgPlan> {
  return pgPlanFrom(await getUserPlanOrThrow(userId))
}

export const PG_PLAN_FEATURE_ERROR = (feature: PgPlanFeature) => ({
  error: 'Your plan does not include this feature. Upgrade your plan to use it.',
  code: 'plan_feature',
  feature,
  upgrade_required: true,
})

/** 403 + null when the plan lacks `feature` (503 when the plan cannot be read). */
export async function requirePgFeature(res: NextApiResponse, userId: string, feature: PgPlanFeature): Promise<PgPlan | null> {
  try {
    const plan = await getPgPlan(userId)
    if (!plan.features[feature]) { res.status(403).json(PG_PLAN_FEATURE_ERROR(feature)); return null }
    return plan
  } catch (e) {
    console.error('[platform-growth/plan] plan lookup failed — denying:', (e as Error)?.message)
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
