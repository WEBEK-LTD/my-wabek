// One entry point for "a customer bought something", whatever the source:
// Wix order webhooks, the WordPress plugin / any shop through
// POST /api/v1/growth/purchases, an accepted quote, or the orders module (lib/commerce)
// through `recordPurchase`. Each step checks its own plan feature and
// settings, and each step is idempotent per order reference.
//
//   1. coupon use (when a code was applied)               allow_loyalty
//   2. loyalty points for the order                       allow_loyalty
//   3. referral conversion (friend's first purchase)      allow_referrals
//   4. abandoned carts closed / recovered                 allow_cart_recovery
//   5. review request scheduled                           allow_review_requests
import { digits } from './core/loyalty-core'
import { firstName, renderTemplate } from './core/text'
import { earnForPurchase, redeemCoupon } from './loyalty'
import { textFor } from './messages'
import { getGrowthPlan } from './plan'
import { onFriendPurchase } from './referrals'
import { closeCartsForOrder, type CartSource } from './carts'
import { scheduleReviewRequest } from './reviews'
import { sendGrowthMessage, findContact } from './send'
import { customerLang, loadSettings } from './settings'

/**
 * What a purchase sets off: everything; `count` = coupon, points and referral
 * are counted but nobody gets a message and no review is asked for; `carts` =
 * only the cart reminders stop (an order copied from a store).
 */
export type FollowUps = 'all' | 'count' | 'carts'

export interface PurchaseInput {
  userId: string
  phone: string
  name?: string | null
  amount: number
  currency?: string | null
  orderRef: string
  source: 'wix' | 'woocommerce' | 'api' | 'quote' | 'commerce'
  couponCode?: string | null
  /** The cart this order completes (Wix checkout id / plugin cart id). */
  cartExternalId?: string | null
  /** false = do not schedule a review request for this order. */
  reviewRequest?: boolean
  /** Default: all. */
  followUps?: FollowUps
}

export interface PurchaseResult {
  points_earned: number
  points_balance: number | null
  coupon_discount: number | null
  coupon_error: string | null
  carts_recovered: number
  review_scheduled: boolean
}

export async function recordPurchase(p: PurchaseInput): Promise<PurchaseResult> {
  const out: PurchaseResult = { points_earned: 0, points_balance: null, coupon_discount: null, coupon_error: null, carts_recovered: 0, review_scheduled: false }
  const phone = digits(p.phone)
  const orderRef = String(p.orderRef || '').slice(0, 200)
  if (!orderRef) return out
  const amount = Math.max(0, Number(p.amount) || 0)
  let plan, settings
  try {
    [plan, settings] = await Promise.all([getGrowthPlan(p.userId), loadSettings(p.userId)])
  } catch (e) {
    console.error('[growth/purchase] settings / plan unavailable:', (e as Error)?.message)
    return out
  }
  const contact = phone.length >= 7 ? await findContact(p.userId, phone) : null
  const name = p.name || contact?.name || null

  // 4 first: a placed order must stop cart reminders even if a later step fails.
  if (plan.features.allow_cart_recovery) {
    const cartSource: CartSource | undefined = p.source === 'wix' || p.source === 'woocommerce' || p.source === 'api' ? p.source : undefined
    try {
      out.carts_recovered = await closeCartsForOrder({ userId: p.userId, phone, source: cartSource, externalId: p.cartExternalId, orderRef, amount, settings })
    } catch (e) { console.error('[growth/purchase] carts:', (e as Error)?.message) }
  }
  if (p.followUps === 'carts') return out
  const silent = p.followUps === 'count'

  if (plan.features.allow_loyalty) {
    if (p.couponCode) {
      try {
        const r = await redeemCoupon({ userId: p.userId, code: p.couponCode, orderRef, orderAmount: amount, phone })
        if (r.ok) out.coupon_discount = r.discount
        else out.coupon_error = r.reason
      } catch (e) { console.error('[growth/purchase] coupon:', (e as Error)?.message) }
    }
    if (phone.length >= 7) {
      try {
        const r = await earnForPurchase({ userId: p.userId, settings, phone, name, contactId: contact?.id, amount, orderRef })
        if (r) {
          out.points_earned = r.earned
          out.points_balance = r.balance
          if (r.earned > 0 && settings.loyalty.enabled && settings.loyalty.notify_earned && !silent) {
            const lang = customerLang(settings, contact?.variables)
            const text = renderTemplate(textFor('loyalty_earned', lang), { name: firstName(name), earned: r.earned, points: r.balance })
            await sendGrowthMessage({ userId: p.userId, phone, text, settings, contactId: contact?.id, kind: 'loyalty_earned' })
          }
        }
      } catch (e) { console.error('[growth/purchase] points:', (e as Error)?.message) }
    }
  }

  if (plan.features.allow_referrals && phone.length >= 7) {
    try { await onFriendPurchase({ userId: p.userId, settings, phone, orderRef, amount, silent }) } catch (e) { console.error('[growth/purchase] referral:', (e as Error)?.message) }
  }

  if (plan.features.allow_review_requests && settings.reviews.on_purchase && p.reviewRequest !== false && !silent && phone.length >= 7) {
    try {
      const r = await scheduleReviewRequest({ userId: p.userId, settings, phone, name, contactId: contact?.id, trigger: 'purchase', orderRef })
      out.review_scheduled = r.ok
    } catch (e) { console.error('[growth/purchase] review:', (e as Error)?.message) }
  }
  return out
}
