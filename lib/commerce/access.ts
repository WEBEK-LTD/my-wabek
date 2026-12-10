// Plan gating + team access for commerce endpoints. Server-side only.
//
//   allow_commerce     (Pro+)      everything commerce
//   allow_price_lists  (Business)  price lists by customer type + discount approval
//   max_products       catalog size      (-1 unlimited; 0 = unlimited when commerce is on)
//   max_orders_month   orders per month  (same reading)
//
// Fails closed: a database error, a missing plan column or no plan → no access.
import type { NextApiRequest, NextApiResponse } from 'next'
import { requireMemberAccess, type JWTPayload } from '@/lib/auth'
import { getUserPlanOrThrow } from '@/lib/middleware'
import { supabaseAdmin } from '@/lib/supabase'
import { isMissingDbObject } from '@/lib/db-compat'

export interface CommerceAccess {
  commerce: boolean
  priceLists: boolean
  maxProducts: number
  maxOrdersMonth: number
}

export const NO_ACCESS: CommerceAccess = { commerce: false, priceLists: false, maxProducts: 0, maxOrdersMonth: 0 }

const limitOf = (v: unknown, enabled: boolean): number => {
  const n = parseInt(String(v ?? ''), 10)
  if (!enabled) return 0
  if (!Number.isFinite(n) || n <= 0) return -1
  return n
}

/** Pure: plan row → access (exported for tests). */
export function accessFromPlan(plan: Record<string, unknown> | null): CommerceAccess {
  if (!plan) return NO_ACCESS
  const commerce = plan.allow_commerce === true
  return {
    commerce,
    priceLists: commerce && plan.allow_price_lists === true,
    maxProducts: limitOf(plan.max_products, commerce),
    maxOrdersMonth: limitOf(plan.max_orders_month, commerce),
  }
}

export async function getCommerceAccess(userId: string): Promise<CommerceAccess> {
  try {
    return accessFromPlan(await getUserPlanOrThrow(userId))
  } catch (e) {
    console.error('[commerce] plan lookup failed — denying:', (e as Error)?.message)
    return NO_ACCESS
  }
}

export const UPGRADE_ERROR = {
  error: 'Commerce is not included in your plan. Upgrade to Pro to sell on WhatsApp.',
  code: 'plan_feature', feature: 'allow_commerce', upgrade_required: true,
} as const
export const PRICE_LISTS_UPGRADE_ERROR = {
  error: 'Price lists and discount approvals are included in the Business plan.',
  code: 'plan_feature', feature: 'allow_price_lists', upgrade_required: true,
} as const
export const MIGRATION_ERROR = { error: 'Commerce is not set up on this server yet (database migration 140 pending).', code: 'migration_required' } as const

export interface CommerceCaller { user: JWTPayload; access: CommerceAccess; ownerId: string; actorId: string }

/**
 * requireMemberAccess('commerce') + plan check. Writes the error response and
 * returns null when the caller may not continue. `write` overrides the method
 * reading (e.g. a POST that only previews).
 */
export async function requireCommerce(
  req: NextApiRequest, res: NextApiResponse,
  opts: { write?: boolean; feature?: 'price_lists' } = {},
): Promise<CommerceCaller | null> {
  const user = await requireMemberAccess(req, res, 'commerce', opts.write === undefined ? {} : { write: opts.write })
  if (!user) return null
  const access = await getCommerceAccess(user.userId)
  if (!access.commerce) { res.status(403).json(UPGRADE_ERROR); return null }
  if (opts.feature === 'price_lists' && !access.priceLists) { res.status(403).json(PRICE_LISTS_UPGRADE_ERROR); return null }
  return { user, access, ownerId: user.userId, actorId: user.actualUserId || user.userId }
}

/** Owner or team admin (approving large discounts). */
export const isManager = (user: JWTPayload) => !user.actualUserId || user.memberRole === 'admin'

/** Sends a 503 migration_required when the error is a missing table; otherwise a 500. */
export function sendDbError(res: NextApiResponse, err: unknown, where: string) {
  if (isMissingDbObject(err)) return res.status(503).json(MIGRATION_ERROR)
  console.error(`[commerce] ${where}:`, (err as { message?: string })?.message || err)
  return res.status(500).json({ error: 'Something went wrong. Please try again.', code: 'server_error' })
}

/** Products count against max_products. */
export async function productLimitReached(userId: string, access: CommerceAccess, adding = 1): Promise<boolean> {
  if (access.maxProducts < 0) return false
  const { count, error } = await supabaseAdmin().from('commerce_products').select('id', { count: 'exact', head: true }).eq('user_id', userId)
  if (error || count === null) return true
  return count + adding > access.maxProducts
}

/** Orders created this calendar month (UTC) against max_orders_month. */
export async function orderLimitReached(userId: string, access: CommerceAccess): Promise<boolean> {
  if (access.maxOrdersMonth < 0) return false
  const now = new Date()
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString()
  const { count, error } = await supabaseAdmin().from('commerce_orders').select('id', { count: 'exact', head: true })
    .eq('user_id', userId).gte('created_at', monthStart)
  if (error || count === null) return true
  return count >= access.maxOrdersMonth
}

export const PRODUCT_LIMIT_ERROR = (max: number) => ({
  error: `Your plan allows ${max} products. Upgrade to add more.`, code: 'plan_limit', limit: max, upgrade_required: true,
})
export const ORDER_LIMIT_ERROR = (max: number) => ({
  error: `Your plan allows ${max} orders per month. Upgrade for more.`, code: 'plan_limit', limit: max, upgrade_required: true,
})
