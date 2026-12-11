// Plan gating + team access for the channels wave (plan columns: migration 259).
// Booleans must be explicitly true; limits: -1 = unlimited, 0 = none, > 0 = cap.
// No Free plan configured at all (getUserPlanOrThrow → null) = not limited,
// like checkPlanFeature. A sub-account / team member uses the owner's plan.
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireMemberAccess, type JWTPayload, type MemberArea } from '@/lib/auth'
import { getUserPlanOrThrow } from '@/lib/middleware'
import { isMissingDbObject } from '@/lib/db-compat'
import { CH_PLAN_FEATURES, CH_PLAN_LIMITS, type ChPlanFeature, type ChPlanLimit } from './plan-fields'

export { CH_PLAN_FEATURES, CH_PLAN_LIMITS }
export type { ChPlanFeature, ChPlanLimit }

export interface ChPlan { features: Record<ChPlanFeature, boolean>; limits: Record<ChPlanLimit, number> }

const toInt = (v: unknown): number => { const x = parseInt(String(v ?? '0'), 10); return Number.isFinite(x) ? x : 0 }

export function chPlanFrom(plan: Record<string, unknown> | null): ChPlan {
  if (!plan) {
    return {
      features: Object.fromEntries(CH_PLAN_FEATURES.map(f => [f, true])) as Record<ChPlanFeature, boolean>,
      limits: Object.fromEntries(CH_PLAN_LIMITS.map(l => [l, -1])) as Record<ChPlanLimit, number>,
    }
  }
  return {
    features: Object.fromEntries(CH_PLAN_FEATURES.map(f => [f, plan[f] === true])) as Record<ChPlanFeature, boolean>,
    limits: Object.fromEntries(CH_PLAN_LIMITS.map(l => [l, toInt(plan[l])])) as Record<ChPlanLimit, number>,
  }
}

/** Throws on database errors (callers fail closed). */
export async function getChPlan(userId: string): Promise<ChPlan> {
  return chPlanFrom(await getUserPlanOrThrow(userId))
}

/** Background jobs: the feature is on for the account (false on errors). */
export async function hasChFeature(userId: string, feature: ChPlanFeature): Promise<boolean> {
  try { return (await getChPlan(userId)).features[feature] } catch { return false }
}

/** -1 = unlimited; 0 = none. */
export const underLimit = (limit: number, used: number) => limit < 0 || (limit > 0 && used < limit)

export const PLAN_FEATURE_ERROR = (feature: ChPlanFeature) => ({
  error: 'Your plan does not include this feature. Upgrade to use it.',
  code: 'plan_feature', feature, upgrade_required: true,
})

export type DB = ReturnType<typeof supabaseAdmin>
export interface ChCtx { user: JWTPayload; db: DB; plan: ChPlan; ownerId: string; actorId: string }

/**
 * requireMemberAccess(area) + the plan flag. Writes the 401/403/503 response
 * itself and returns null when refused. `write` defaults to the HTTP method.
 */
export async function requireChannels(
  req: NextApiRequest, res: NextApiResponse,
  opts: { area: Extract<MemberArea, 'channels' | 'email_marketing' | 'integrations' | 'inbox'>; feature: ChPlanFeature | ChPlanFeature[]; write?: boolean },
): Promise<ChCtx | null> {
  const user = await requireMemberAccess(req, res, opts.area, opts.write === undefined ? {} : { write: opts.write })
  if (!user) return null
  let plan: ChPlan
  try { plan = await getChPlan(user.userId) } catch (e) {
    console.error('[channels/plan] plan lookup failed — denying:', (e as Error)?.message)
    res.status(503).json({ error: 'Could not check your plan, please try again.', code: 'plan_unavailable' })
    return null
  }
  const wanted = Array.isArray(opts.feature) ? opts.feature : [opts.feature]
  if (!wanted.some(f => plan.features[f])) { res.status(403).json(PLAN_FEATURE_ERROR(wanted[0])); return null }
  return { user, db: supabaseAdmin(), plan, ownerId: user.userId, actorId: user.actualUserId || user.userId }
}

/** Uniform DB error response: 503 not_migrated for a missing table/column, 500 otherwise. */
export function chDbError(res: NextApiResponse, e: unknown, where: string) {
  if (isMissingDbObject(e as { code?: string; message?: string })) {
    return res.status(503).json({ error: 'This feature is not set up on this server yet', code: 'not_migrated' })
  }
  console.error(`[channels] ${where}:`, (e as Error)?.message || e)
  return res.status(500).json({ error: 'Something went wrong' })
}
