// Plan gating of CRM insights & B2B (plan columns from migration 239).
// Booleans must be explicitly true (a plan without the column gets nothing);
// limits: -1 = unlimited, 0 = none, > 0 = cap. Team members and sub-accounts
// use the owner's plan (getUserPlanOrThrow).
import type { NextApiResponse } from 'next'
import { getUserPlanOrThrow } from '@/lib/middleware'
import { IB_PLAN_FEATURES, IB_PLAN_LIMITS, type IbPlanFeature, type IbPlanLimit } from './plan-fields'
export { IB_PLAN_FEATURES, IB_PLAN_LIMITS }
export type { IbPlanFeature, IbPlanLimit }

export interface IbPlan {
  features: Record<IbPlanFeature, boolean>
  limits: Record<IbPlanLimit, number>
}

const toInt = (v: unknown): number => {
  const x = parseInt(String(v ?? '0'), 10)
  return Number.isFinite(x) ? x : 0
}

export function ibPlanFrom(plan: Record<string, unknown> | null | undefined): IbPlan {
  const features = Object.fromEntries(IB_PLAN_FEATURES.map(f => [f, plan?.[f] === true])) as Record<IbPlanFeature, boolean>
  const limits = Object.fromEntries(IB_PLAN_LIMITS.map(l => [l, toInt(plan?.[l])])) as Record<IbPlanLimit, number>
  return { features, limits }
}

/** Throws on database errors (callers fail closed). */
export async function getIbPlan(ownerId: string): Promise<IbPlan> {
  return ibPlanFrom(await getUserPlanOrThrow(ownerId))
}

export const PLAN_FEATURE_ERROR = (feature: IbPlanFeature) => ({
  error: 'Your plan does not include this feature. Upgrade to use it.',
  code: 'plan_feature',
  feature,
  upgrade_required: true,
})

export const PLAN_LIMIT_ERROR = (limit: IbPlanLimit, max: number) => ({
  error: 'You have reached the limit of your plan. Upgrade to add more.',
  code: 'plan_limit',
  limit: max,
  field: limit,
  upgrade_required: true,
})

/** Whether one more fits under `limit` (count = current usage). */
export function underLimit(limit: number, count: number): boolean {
  if (limit < 0) return true
  if (limit === 0) return false
  return count < limit
}

/** 403 + null when the plan lacks `feature`; 503 + null when the plan cannot be read. */
export async function requireIbFeature(res: NextApiResponse, ownerId: string, feature: IbPlanFeature): Promise<IbPlan | null> {
  try {
    const plan = await getIbPlan(ownerId)
    if (!plan.features[feature]) { res.status(403).json(PLAN_FEATURE_ERROR(feature)); return null }
    return plan
  } catch (e) {
    console.error('[insights/plan] plan lookup failed — denying:', (e as Error)?.message)
    res.status(503).json({ error: 'Could not check your plan, please try again.', code: 'plan_unavailable' })
    return null
  }
}

/** Background jobs: the feature is on for the account (false on errors). */
export async function hasIbFeature(ownerId: string, feature: IbPlanFeature): Promise<boolean> {
  try { return (await getIbPlan(ownerId)).features[feature] } catch { return false }
}
