// Plan gating for the number-health / send-quality features (server only).
// A sub-account uses its owner's plan (getUserPlanOrThrow). Columns added by
// migration 130; before it runs every feature reads as "not on this plan".
import type { NextApiResponse } from 'next'
import { getUserPlanOrThrow } from '@/lib/middleware'
import { NH_PLAN_FEATURES } from '../plan-fields'

export const NH_FEATURES = NH_PLAN_FEATURES
export type NhFeature = (typeof NH_FEATURES)[number]

/** Lowest plan tier that has each feature (shown on the upgrade card). */
export const FEATURE_TIER: Record<NhFeature, 'starter' | 'pro'> = {
  allow_number_health: 'starter', allow_warmup: 'starter', allow_send_rules: 'starter',
  allow_template_assistant: 'pro', allow_messaging_cost: 'pro', allow_best_send_time: 'pro', allow_ab_tests: 'pro',
}

export interface NhAccess {
  plan: string | null
  features: Record<NhFeature, boolean>
  limits: { template_assists_month: number; warmup_numbers: number }
}

const cache = new Map<string, { v: NhAccess; exp: number }>()

const intOr = (v: unknown, d: number) => { const n = parseInt(String(v ?? ''), 10); return Number.isFinite(n) ? n : d }

/** Feature flags for an account. Throws on DB errors (callers fail closed). */
export async function nhAccess(userId: string): Promise<NhAccess> {
  const hit = cache.get(userId)
  if (hit && hit.exp > Date.now()) return hit.v
  const plan = await getUserPlanOrThrow(userId)
  const features = Object.fromEntries(NH_FEATURES.map(f => [f, plan ? plan[f] === true : true])) as Record<NhFeature, boolean>
  const v: NhAccess = {
    plan: plan ? String(plan.name || '') : null,
    features,
    limits: {
      template_assists_month: plan ? intOr(plan.max_template_assists_month, 0) : -1,
      warmup_numbers: plan ? intOr(plan.max_warmup_numbers, 0) : -1,
    },
  }
  cache.set(userId, { v, exp: Date.now() + 30_000 })
  if (cache.size > 5000) cache.clear()
  return v
}

export async function hasFeature(userId: string, f: NhFeature): Promise<boolean> {
  try { return (await nhAccess(userId)).features[f] } catch (e) {
    console.error('[number-health] plan check failed — denying:', (e as Error)?.message)
    return false
  }
}

/** 403 `{ code: 'plan_feature', feature, tier }` when the plan lacks `f`. */
export async function requireFeature(res: NextApiResponse, userId: string, f: NhFeature): Promise<boolean> {
  if (await hasFeature(userId, f)) return true
  res.status(403).json({ error: 'Upgrade required', code: 'plan_feature', feature: f, tier: FEATURE_TIER[f], upgrade_required: true })
  return false
}

/** Filter for number_health_alerts: alerts of these numbers and of the whole account. */
export const alertsOfNumbers = (ids: string[]) => `instance_id.is.null${ids.length ? `,instance_id.in.(${ids.join(',')})` : ''}`
