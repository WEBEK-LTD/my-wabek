// WABEK plans bought on Wix: which account has one, and how it ends. A plan paid on
// WABEK or given by an admin is never touched by what happens on Wix.
import type { supabaseAdmin } from './supabase'
import { pickPlan, planByCode, planRefs, type PlanCode } from './plan-codes'

type DB = ReturnType<typeof supabaseAdmin>

// Map Wix vendorProductId → WABEK plan code
const WIX_PLAN_MAP: Record<string, string> = {
  'basic':    'free',
  'starter':  'starter',
  'pro':      'pro',
  'business': 'business',
}

/** The WABEK plan sold on Wix under this product, or else one with exactly this name. */
export async function wixPlan(db: DB, vendorProductId: string) {
  const want = String(WIX_PLAN_MAP[vendorProductId] || vendorProductId || '').trim().toLowerCase()
  if (!want) return null
  const plans = await planRefs(db)
  return pickPlan(plans, want as PlanCode) || plans.find(p => p.name.trim().toLowerCase() === want) || null
}

export const planSourceKey = (userId: string) => `wix_plan_source_${userId}`

/** plan_cancelled semantics: back to the Free plan, no expiry. */
export async function endWixPlan(db: DB, userId: string): Promise<void> {
  const freePlan = await planByCode(db, 'free')
  if (freePlan) {
    const { error } = await db.from('users').update({ plan_id: freePlan.id, plan_expires_at: null, updated_at: new Date().toISOString() }).eq('id', userId)
    if (error) throw error
  }
  await db.from('system_settings').delete().eq('key', planSourceKey(userId))
}

/**
 * Whether the user's CURRENT WABEK plan was bought through Wix billing for
 * this instance (and not since replaced, e.g. by Stripe or an admin).
 */
export async function planCameFromWix(db: DB, userId: string, instanceId: string): Promise<boolean> {
  const { data: user, error } = await db.from('users').select('plan_id').eq('id', userId).maybeSingle()
  if (error) throw error
  if (!user?.plan_id) return false

  const { data: src, error: failed } = await db.from('system_settings').select('value').eq('key', planSourceKey(userId)).maybeSingle()
  if (failed) throw failed
  const rec = (src?.value || null) as { instanceId?: string; planId?: string } | null
  if (rec) return rec.instanceId === instanceId && rec.planId === user.plan_id

  // Purchases made before the source record existed: the latest Wix billing
  // log for this instance + user must match the current plan, and no live
  // Stripe subscription may hold it.
  const { data: logs } = await db.from('system_settings').select('key, value, updated_at')
    .like('key', `wix_billing_${instanceId}_%`).order('updated_at', { ascending: false }).limit(20)
  const last = (logs || []).map(l => l.value as { event?: string; userId?: string; vendorProductId?: string })
    .find(v => v?.userId === userId && (v.event === 'plan_purchased' || v.event === 'plan_upgraded'))
  if (!last) return false
  if ((await wixPlan(db, String(last.vendorProductId || '')))?.id !== user.plan_id) return false
  const { data: liveSub } = await db.from('subscriptions').select('id')
    .eq('user_id', userId).not('stripe_subscription_id', 'is', null)
    .in('status', ['active', 'trialing', 'past_due']).limit(1).maybeSingle()
  return !liveSub
}

/** Whether Wix charges for the account's current plan (through any of its linked stores). */
export async function billedByWix(db: DB, userId: string): Promise<boolean> {
  const { data: links, error } = await db.from('wix_user_links').select('wix_instance_id').eq('user_id', userId)
  if (error) throw error
  for (const l of links || []) if (await planCameFromWix(db, userId, String(l.wix_instance_id))) return true
  return false
}
