// Pure Google Play helpers (no I/O): subscription state mapping, the account
// hash, the subscription id scheme and RTDN decoding. Unit-tested in
// tests/billing-stores/.
import { createHash } from 'crypto'
import { GOOGLE_TRIAL_OFFER_ID, parseGoogleProduct, type StoreCycle, type StorePlan } from './products'
import type { SubscriptionPurchaseV2 } from './google-play-api'

export type MappedStatus = 'active' | 'trialing' | 'past_due' | 'paused' | 'cancelled'

/**
 * `obfuscatedAccountIdAndroid` sent with every purchase: SHA-256 of a fixed
 * prefix + the WABEK user id, hex (64 chars, Play's maximum). One-way, stable
 * across secret rotations, and checked by the server on verify.
 */
export function googleAccountHash(userId: string): string {
  return createHash('sha256').update(`wabek-play-account:${String(userId).toLowerCase()}`).digest('hex')
}

export function sha256Hex(v: string): string {
  return createHash('sha256').update(v).digest('hex')
}

/**
 * Subscription id stored in subscriptions.stripe_subscription_id:
 *   google:<first 40 hex of SHA-256(root purchase token)>
 * The root token is the FIRST token of a chain: upgrades, downgrades and
 * re-subscriptions from the app carry `linkedPurchaseToken` (the token they
 * replace), so the whole chain keeps one id. Raw tokens are never used as ids
 * (they are long, and they are credentials for the Play API).
 */
export function googleSubscriptionId(rootPurchaseToken: string): string {
  return `google:${sha256Hex(rootPurchaseToken).slice(0, 40)}`
}

export function isGoogleSubscriptionId(id: unknown): boolean {
  return typeof id === 'string' && id.startsWith('google:')
}

export interface GoogleState {
  /** null = nothing to grant yet (pending purchase / pending purchase cancelled). */
  status: MappedStatus | null
  pending: boolean
  plan: StorePlan | null
  cycle: StoreCycle | null
  productId: string | null
  basePlanId: string | null
  expiresAt: number | null
  startAt: number | null
  autoRenew: boolean | null
  acknowledged: boolean
  test: boolean
}

/**
 * subscriptionsv2 → WABEK status (same vocabulary as Stripe / Apple):
 *   ACTIVE                      → trialing during the free-trial phase, else active
 *   CANCELED (auto-renew off)   → active / trialing until expiryTime, cancel_at_period_end; then cancelled
 *   IN_GRACE_PERIOD             → past_due (payment failed, the user keeps access)
 *   ON_HOLD                     → paused (account hold: no access until the payment is fixed)
 *   PAUSED                      → paused
 *   EXPIRED                     → cancelled (also revoked / refunded-and-revoked)
 *   PENDING                     → nothing granted yet (pending payment, e.g. cash)
 *   PENDING_PURCHASE_CANCELED   → nothing granted
 */
export function mapGoogleSubscription(sub: SubscriptionPurchaseV2, now = Date.now()): GoogleState {
  const item = pickLineItem(sub)
  const basePlanId = item?.offerDetails?.basePlanId || null
  const parsed = item ? parseGoogleProduct(item.productId, basePlanId) : null
  const expiresAt = item?.expiryTime ? Date.parse(item.expiryTime) : null
  const startAt = sub.startTime ? Date.parse(sub.startTime) : null
  // A smaller plan chosen for the next renewal: Play turns auto-renew off on the current item and adds
  // the new one without an expiry. The subscription goes on, so it must not look cancelled.
  const changesAtRenewal = !!item && (!!item.deferredItemReplacement
    || (sub.lineItems || []).some(i => i !== item && /^wabek_/.test(i.productId || '') && !i.expiryTime && i.autoRenewingPlan?.autoRenewEnabled !== false))
  const autoRenew = changesAtRenewal ? true : item?.autoRenewingPlan ? item.autoRenewingPlan.autoRenewEnabled !== false : null
  const inTrial = !!item && (item.offerPhase
    ? !!item.offerPhase.freeTrial
    // Older responses have no offerPhase: the trial offer within its first 3 days.
    : item.offerDetails?.offerId === GOOGLE_TRIAL_OFFER_ID && startAt !== null && expiresAt !== null && expiresAt - startAt <= 4 * 86_400_000)
  const live = expiresAt !== null && expiresAt > now

  let status: MappedStatus | null
  switch (sub.subscriptionState) {
    case 'SUBSCRIPTION_STATE_ACTIVE':
      status = inTrial ? 'trialing' : 'active'; break
    case 'SUBSCRIPTION_STATE_CANCELED':
      status = live ? (inTrial ? 'trialing' : 'active') : 'cancelled'; break
    case 'SUBSCRIPTION_STATE_IN_GRACE_PERIOD':
      status = 'past_due'; break
    case 'SUBSCRIPTION_STATE_ON_HOLD':
    case 'SUBSCRIPTION_STATE_PAUSED':
      status = 'paused'; break
    case 'SUBSCRIPTION_STATE_EXPIRED':
      status = 'cancelled'; break
    case 'SUBSCRIPTION_STATE_PENDING':
    case 'SUBSCRIPTION_STATE_PENDING_PURCHASE_CANCELED':
    default:
      status = null
  }
  return {
    status,
    pending: sub.subscriptionState === 'SUBSCRIPTION_STATE_PENDING',
    plan: parsed?.plan || null,
    cycle: parsed?.cycle || null,
    productId: item?.productId || null,
    basePlanId,
    expiresAt,
    startAt,
    autoRenew: sub.subscriptionState === 'SUBSCRIPTION_STATE_CANCELED' ? false : autoRenew,
    acknowledged: sub.acknowledgementState === 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
    test: !!sub.testPurchase,
  }
}

/** The WABEK line item (one per purchase for WABEK; the latest-expiring if several). */
function pickLineItem(sub: SubscriptionPurchaseV2) {
  const items = (sub.lineItems || []).filter(i => /^wabek_/.test(i.productId || ''))
  if (!items.length) return (sub.lineItems || [])[0] || null
  return items.sort((a, b) => (Date.parse(b.expiryTime || '') || 0) - (Date.parse(a.expiryTime || '') || 0))[0]
}

// ── Real-time developer notifications (Pub/Sub push) ─────────────────────────

export const RTDN_SUBSCRIPTION_TYPES: Record<number, string> = {
  1: 'SUBSCRIPTION_RECOVERED', 2: 'SUBSCRIPTION_RENEWED', 3: 'SUBSCRIPTION_CANCELED', 4: 'SUBSCRIPTION_PURCHASED',
  5: 'SUBSCRIPTION_ON_HOLD', 6: 'SUBSCRIPTION_IN_GRACE_PERIOD', 7: 'SUBSCRIPTION_RESTARTED', 8: 'SUBSCRIPTION_PRICE_CHANGE_CONFIRMED',
  9: 'SUBSCRIPTION_DEFERRED', 10: 'SUBSCRIPTION_PAUSED', 11: 'SUBSCRIPTION_PAUSE_SCHEDULE_CHANGED', 12: 'SUBSCRIPTION_REVOKED',
  13: 'SUBSCRIPTION_EXPIRED', 17: 'SUBSCRIPTION_ITEMS_CHANGED', 18: 'SUBSCRIPTION_CANCELLATION_SCHEDULED',
  19: 'SUBSCRIPTION_PRICE_CHANGE_UPDATED', 20: 'SUBSCRIPTION_PENDING_PURCHASE_CANCELED', 22: 'SUBSCRIPTION_PRICE_STEP_UP_CONSENT_UPDATED',
}

export type RtdnMessage =
  | { kind: 'subscription'; messageId: string; packageName: string; purchaseToken: string; notificationType: number; typeName: string; eventTimeMillis: number }
  | { kind: 'voided'; messageId: string; packageName: string; purchaseToken: string; orderId: string | null; refundType: number | null; eventTimeMillis: number }
  | { kind: 'test'; messageId: string; packageName: string; eventTimeMillis: number }
  | { kind: 'other'; messageId: string; packageName: string; eventTimeMillis: number }

/**
 * Decode a Pub/Sub push body: { message: { data: base64(DeveloperNotification), messageId }, subscription }.
 * Throws on anything malformed (the endpoint answers 400 so Pub/Sub does not keep retrying garbage forever
 * — a dead-letter policy or the retry limit ends it).
 */
export function decodeRtdn(body: unknown): RtdnMessage {
  const msg = (body as { message?: { data?: unknown; messageId?: unknown; message_id?: unknown } } | null)?.message
  if (!msg || typeof msg.data !== 'string') throw new Error('Not a Pub/Sub push message')
  const messageId = String(msg.messageId || msg.message_id || '')
  if (!messageId) throw new Error('Missing messageId')
  let n: Record<string, any>
  try {
    n = JSON.parse(Buffer.from(msg.data, 'base64').toString('utf8'))
  } catch {
    throw new Error('Message data is not base64 JSON')
  }
  if (!n || typeof n !== 'object') throw new Error('Empty notification')
  const packageName = String(n.packageName || '')
  const eventTimeMillis = Number(n.eventTimeMillis) || 0
  if (n.testNotification) return { kind: 'test', messageId, packageName, eventTimeMillis }
  if (n.subscriptionNotification) {
    const s = n.subscriptionNotification
    const purchaseToken = String(s.purchaseToken || '')
    if (!purchaseToken) throw new Error('Missing purchaseToken')
    const notificationType = Number(s.notificationType) || 0
    return { kind: 'subscription', messageId, packageName, purchaseToken, notificationType, typeName: RTDN_SUBSCRIPTION_TYPES[notificationType] || `TYPE_${notificationType}`, eventTimeMillis }
  }
  if (n.voidedPurchaseNotification) {
    const v = n.voidedPurchaseNotification
    const purchaseToken = String(v.purchaseToken || '')
    if (!purchaseToken) throw new Error('Missing purchaseToken')
    return { kind: 'voided', messageId, packageName, purchaseToken, orderId: v.orderId ? String(v.orderId) : null, refundType: v.refundType != null ? Number(v.refundType) : null, eventTimeMillis }
  }
  return { kind: 'other', messageId, packageName, eventTimeMillis }
}

/** Constant-time compare for the push endpoint's ?token=. */
export function tokenMatches(given: unknown, expected: string | undefined): boolean {
  if (!expected || typeof given !== 'string' || !given) return false
  const a = sha256Hex(given), b = sha256Hex(expected)
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}
