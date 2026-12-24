// The plan's limit of active coupon codes (codes made for one customer do not count).
import { supabaseAdmin } from '@/lib/supabase'
import { underLimit, type GrowthPlan } from './plan'

export const activeCodes = (ownerId: string) => supabaseAdmin().from('coupons')
  .select('id', { count: 'exact', head: true }).eq('user_id', ownerId).eq('source', 'manual').eq('is_active', true)

/** The answer (403) when the account cannot have one more active code, else null. */
export async function couponLimitReached(ownerId: string, plan: GrowthPlan) {
  const { count, error } = await activeCodes(ownerId)
  if (error) throw error
  const limit = plan.limits.max_coupons
  return underLimit(limit, count || 0) ? null : { error: `Your plan allows ${limit} active coupon codes.`, code: 'plan_limit', limit, upgrade_required: true }
}
