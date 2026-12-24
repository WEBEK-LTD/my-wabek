// Coupons and loyalty points (roadmap #69) — database side.
import { supabaseAdmin } from '@/lib/supabase'
import { checkCoupon, digits, normalizeCode, pointsForPurchase, randomCouponCode, type CouponLike } from './core/loyalty-core'
import type { GrowthSettings } from './settings'

export type LoyaltyKind = 'earn' | 'redeem' | 'adjust' | 'referral' | 'signup' | 'expire'

export interface LoyaltyAccount {
  id: string; user_id: string; phone: string; name: string | null; contact_id: string | null
  points_balance: number; lifetime_points: number; total_spent: number; orders_count: number; last_order_at: string | null
}

export interface CouponRow extends CouponLike {
  id: string; user_id: string; description: string | null; currency: string | null; source: string; created_at: string
}

export interface RewardRow {
  id: string; user_id: string; name: string; description: string | null; points_cost: number
  discount_type: 'percent' | 'fixed'; discount_value: number; valid_days: number; is_active: boolean
}

const db = () => supabaseAdmin()

export async function findAccount(userId: string, phone: string): Promise<LoyaltyAccount | null> {
  const p = digits(phone)
  if (!p) return null
  const { data } = await db().from('loyalty_accounts').select('*').eq('user_id', userId).eq('phone', p).maybeSingle()
  return (data as LoyaltyAccount) || null
}

export async function getOrCreateAccount(userId: string, phone: string, extra: { name?: string | null; contactId?: string | null } = {}): Promise<LoyaltyAccount> {
  const p = digits(phone)
  if (p.length < 7) throw new Error('invalid_phone')
  const existing = await findAccount(userId, p)
  if (existing) {
    if ((extra.name && !existing.name) || (extra.contactId && !existing.contact_id)) {
      await db().from('loyalty_accounts').update({ name: existing.name || extra.name || null, contact_id: existing.contact_id || extra.contactId || null }).eq('id', existing.id)
    }
    return existing
  }
  const { data, error } = await db().from('loyalty_accounts')
    .upsert({ user_id: userId, phone: p, name: extra.name || null, contact_id: extra.contactId || null }, { onConflict: 'user_id,phone', ignoreDuplicates: false })
    .select('*').single()
  if (error) throw error
  return data as LoyaltyAccount
}

/**
 * Add (or with a negative value remove) points. The ledger row is written
 * first: the unique index on (user_id, order_ref) for 'earn' makes a retried
 * order webhook a no-op ({ duplicate: true }). Returns the new balance, or
 * `insufficient` when the balance would go below zero.
 */
export async function applyPoints(p: {
  account: LoyaltyAccount; points: number; kind: LoyaltyKind
  orderRef?: string | null; amount?: number | null; rewardId?: string | null; couponId?: string | null; note?: string | null; createdBy?: string | null
  isOrder?: boolean
}): Promise<{ ok: true; balance: number; duplicate?: boolean } | { ok: false; reason: 'insufficient' | 'failed' }> {
  const points = Math.trunc(p.points)
  const { data: tx, error } = await db().from('loyalty_transactions').insert({
    user_id: p.account.user_id, account_id: p.account.id, kind: p.kind, points,
    order_ref: p.orderRef || null, amount: p.amount ?? null, reward_id: p.rewardId || null, coupon_id: p.couponId || null,
    note: p.note ? String(p.note).slice(0, 300) : null, created_by: p.createdBy || null,
  }).select('id').single()
  if (error) {
    if (error.code === '23505') return { ok: true, balance: p.account.points_balance, duplicate: true }
    console.error('[growth/loyalty] ledger insert failed:', error.message)
    return { ok: false, reason: 'failed' }
  }
  const { data: balance, error: rpcErr } = await db().rpc('loyalty_apply_points', {
    p_account: p.account.id, p_points: points, p_spent: p.isOrder ? Number(p.amount) || 0 : 0, p_order: !!p.isOrder,
  })
  if (rpcErr || balance === null || balance === undefined) {
    await db().from('loyalty_transactions').delete().eq('id', tx.id)
    if (rpcErr) console.error('[growth/loyalty] balance update failed:', rpcErr.message)
    return { ok: false, reason: rpcErr ? 'failed' : 'insufficient' }
  }
  return { ok: true, balance: Number(balance) }
}

/** Points for an order (no-op when loyalty is off or the order earns nothing). */
export async function earnForPurchase(p: {
  userId: string; settings: GrowthSettings; phone: string; name?: string | null; contactId?: string | null; amount: number; orderRef: string
}): Promise<{ earned: number; balance: number; account: LoyaltyAccount } | null> {
  const account = await getOrCreateAccount(p.userId, p.phone, { name: p.name, contactId: p.contactId })
  const earned = p.settings.loyalty.enabled ? pointsForPurchase(p.amount, p.settings.loyalty) : 0
  const r = await applyPoints({ account, points: earned, kind: 'earn', orderRef: p.orderRef, amount: p.amount, isOrder: true, note: null })
  if (!r.ok || r.duplicate) return null
  return { earned, balance: r.balance, account }
}

// ── Coupons ──────────────────────────────────────────────────────────────

export async function findCoupon(userId: string, code: string): Promise<CouponRow | null> {
  const c = normalizeCode(code)
  if (!c) return null
  const { data } = await db().from('coupons').select('*').eq('user_id', userId).eq('code', c).limit(1)
  return (data?.[0] as CouponRow) || null
}

export async function customerUses(couponId: string, phone: string | null | undefined): Promise<number> {
  const p = digits(phone)
  if (!p) return 0
  const { count } = await db().from('coupon_redemptions').select('id', { count: 'exact', head: true }).eq('coupon_id', couponId).eq('phone', p)
  return count || 0
}

export async function validateCoupon(userId: string, code: string, orderAmount: number, phone?: string | null) {
  const coupon = await findCoupon(userId, code)
  if (!coupon) return { ok: false as const, reason: 'not_found' as const }
  const uses = await customerUses(coupon.id, phone)
  const r = checkCoupon(coupon, { orderAmount, phone, customerUses: uses })
  return r.ok ? { ok: true as const, coupon, discount: r.discount } : { ok: false as const, reason: r.reason, coupon }
}

/** Record a coupon use for an order (atomic count; a retried order is a no-op). */
export async function redeemCoupon(p: { userId: string; code: string; orderRef?: string | null; orderAmount: number; phone?: string | null }) {
  const v = await validateCoupon(p.userId, p.code, p.orderAmount, p.phone)
  if (!v.ok) return v
  if (p.orderRef) {
    const { data: prior } = await db().from('coupon_redemptions').select('id, discount_amount').eq('coupon_id', v.coupon.id).eq('order_ref', p.orderRef).maybeSingle()
    if (prior) return { ok: true as const, coupon: v.coupon, discount: Number(prior.discount_amount) || 0, duplicate: true }
  }
  const { data: claimed, error } = await db().rpc('coupon_claim', { p_coupon: v.coupon.id })
  if (error || !claimed) return { ok: false as const, reason: 'used_up' as const, coupon: v.coupon }
  const { error: insErr } = await db().from('coupon_redemptions').insert({
    coupon_id: v.coupon.id, user_id: p.userId, phone: digits(p.phone) || null, order_ref: p.orderRef || null,
    order_amount: p.orderAmount, discount_amount: v.discount,
  })
  if (insErr && insErr.code !== '23505') console.error('[growth/loyalty] redemption insert failed:', insErr.message)
  return { ok: true as const, coupon: v.coupon, discount: v.discount }
}

/** Create a coupon with a unique random code (personal reward / campaign gifts). */
export async function issuePersonalCoupon(p: {
  userId: string; prefix: string; phone: string; discountType: 'percent' | 'fixed'; discountValue: number; validDays: number
  source: 'reward' | 'referral' | 'campaign'; description?: string | null
}): Promise<CouponRow | null> {
  const expires = new Date(Date.now() + Math.max(1, p.validDays) * 86_400_000).toISOString()
  for (let attempt = 0; attempt < 4; attempt++) {
    const { data, error } = await db().from('coupons').insert({
      user_id: p.userId, code: randomCouponCode(p.prefix), description: p.description || null,
      discount_type: p.discountType, discount_value: p.discountValue, max_redemptions: 1, per_customer_limit: 1,
      expires_at: expires, is_active: true, source: p.source, phone: digits(p.phone) || null,
    }).select('*').single()
    if (!error) return data as CouponRow
    if (error.code !== '23505') { console.error('[growth/loyalty] coupon issue failed:', error.message); return null }
  }
  return null
}

/** The account's rewards in the order customers count them in ("redeem 2" = the second active one). */
export async function listRewards(userId: string): Promise<RewardRow[]> {
  const { data, error } = await db().from('loyalty_rewards').select('*').eq('user_id', userId).order('points_cost', { ascending: true }).order('id')
  if (error) throw error
  return (data || []) as RewardRow[]
}
export const activeRewards = async (userId: string): Promise<RewardRow[]> => (await listRewards(userId)).filter(r => r.is_active)

/** Whether an order number was used for points before: the same order never earns twice. */
export async function orderIsUsed(userId: string, orderRef: string): Promise<boolean> {
  const { data, error } = await db().from('loyalty_transactions').select('id').eq('user_id', userId).eq('kind', 'earn').eq('order_ref', orderRef).limit(1)
  if (error) throw error
  return !!data?.length
}

/** Spend points on a reward: deduct, then issue a one-time personal coupon. */
export async function redeemReward(p: { userId: string; settings: GrowthSettings; account: LoyaltyAccount; reward: RewardRow; createdBy?: string | null }) {
  if (p.account.points_balance < p.reward.points_cost) return { ok: false as const, reason: 'insufficient' as const }
  const spent = await applyPoints({ account: p.account, points: -p.reward.points_cost, kind: 'redeem', rewardId: p.reward.id, note: p.reward.name, createdBy: p.createdBy })
  if (!spent.ok) return { ok: false as const, reason: spent.reason }
  const coupon = await issuePersonalCoupon({
    userId: p.userId, prefix: 'RW', phone: p.account.phone, discountType: p.reward.discount_type, discountValue: Number(p.reward.discount_value),
    validDays: p.reward.valid_days || p.settings.loyalty.reward_valid_days, source: 'reward', description: p.reward.name,
  })
  if (!coupon) {
    // Give the points back: the customer must never lose points without a code.
    await applyPoints({ account: { ...p.account, points_balance: spent.balance }, points: p.reward.points_cost, kind: 'adjust', note: 'refund: reward code could not be created' })
    return { ok: false as const, reason: 'failed' as const }
  }
  return { ok: true as const, coupon, balance: spent.balance }
}
