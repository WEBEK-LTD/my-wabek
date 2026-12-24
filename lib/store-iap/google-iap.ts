// Google Play Billing → WABEK plans. Every state change (app verify, RTDN,
// daily expiry check) re-reads the purchase from the Play Developer API
// (subscriptionsv2.get) and writes it through the same path as Stripe and
// Apple (applySubscriptionState), so the billing page, plan limits, Admin →
// Subscriptions and the MRR summary all see it.
import type { SupabaseClient } from '@supabase/supabase-js'
import { billedByWix } from '../wix-plan'
import { applySubscriptionState, LIVE_SUB_STATUSES } from '../stripe'
import { planIdFor } from '../apple-iap'
import { acknowledgeSubscription, getSubscriptionV2, GOOGLE_PLAY_PACKAGE, GooglePlayError, type SubscriptionPurchaseV2 } from './google-play-api'
import { googleAccountHash, googleSubscriptionId, isGoogleSubscriptionId, mapGoogleSubscription, sha256Hex, type GoogleState } from './google-state'

type DB = SupabaseClient

export interface GoogleApplyResult {
  outcome: 'applied' | 'pending' | 'superseded' | 'unlinked' | 'ignored'
  userId: string | null
  subscriptionId: string | null
  planId: string | null
  state: GoogleState
}

interface PurchaseRow {
  token_hash: string; purchase_token: string; root_id: string; user_id: string | null
  superseded_by: string | null; acknowledged: boolean
}

async function loadRow(db: DB, tokenHash: string): Promise<PurchaseRow | null> {
  const { data, error } = await db.from('google_play_purchases')
    .select('token_hash, purchase_token, root_id, user_id, superseded_by, acknowledged')
    .eq('token_hash', tokenHash).maybeSingle()
  if (error) throw new Error(`google_play_purchases read failed: ${error.message}`)
  return (data as PurchaseRow | null) || null
}

/**
 * The other live billing source of a user, if any (Apple, Stripe, reseller,
 * a manual / gift period, or a plan bought on Wix). A Play purchase must not
 * stack on top of it (double billing).
 */
export async function otherLiveBilling(db: DB, userId: string, ownSubscriptionId: string | null): Promise<'apple' | 'google' | 'web' | 'manual' | 'wix' | null> {
  const [wix, { data: rows, error }] = await Promise.all([
    billedByWix(db, userId),
    db.from('subscriptions').select('stripe_subscription_id, status, current_period_end')
      .eq('user_id', userId).in('status', [...LIVE_SUB_STATUSES]).order('created_at', { ascending: false }).limit(1),
  ])
  if (error) throw new Error(`subscriptions read failed: ${error.message}`)
  if (wix) return 'wix'
  const s = (rows || [])[0] as { stripe_subscription_id: string | null; current_period_end: string | null } | undefined
  if (!s) return null
  const sid = s.stripe_subscription_id
  if (!sid) return s.current_period_end && Date.parse(s.current_period_end) < Date.now() ? null : 'manual'
  // Another Play subscription chain (a replacement purchase shares the root id).
  if (isGoogleSubscriptionId(sid)) return sid === ownSubscriptionId ? null : 'google'
  if (sid.startsWith('apple:')) return 'apple'
  return 'web'
}

/**
 * Apply one purchase token. `verifyingUserId` = the signed-in account calling
 * /api/mobile/iap/verify (null for notifications and cron).
 */
export async function applyGooglePurchase(db: DB, p: {
  purchaseToken: string
  verifyingUserId?: string | null
  sub?: SubscriptionPurchaseV2
  fetchImpl?: typeof fetch
  now?: number
}): Promise<GoogleApplyResult> {
  const fetchImpl = p.fetchImpl || fetch
  const sub = p.sub || await getSubscriptionV2(p.purchaseToken, fetchImpl)
  const state = mapGoogleSubscription(sub, p.now)
  const tokenHash = sha256Hex(p.purchaseToken)
  const row = await loadRow(db, tokenHash)
  const linkedToken = sub.linkedPurchaseToken || null
  const linkedHash = linkedToken ? sha256Hex(linkedToken) : null
  const linkedRow = linkedHash ? await loadRow(db, linkedHash) : null
  const obfuscated = sub.externalAccountIdentifiers?.obfuscatedExternalAccountId || null

  // ── Whose purchase is it? ────────────────────────────────────────────────
  let userId: string | null = row?.user_id || linkedRow?.user_id || null
  if (p.verifyingUserId) {
    const mine = googleAccountHash(p.verifyingUserId)
    // Bought from another WABEK account (the hash is set by the app on every purchase).
    if (obfuscated && obfuscated !== mine) throw new GooglePlayError('This purchase belongs to another account', 409, 'iap_other_account')
    if (userId && userId !== p.verifyingUserId) throw new GooglePlayError('This purchase belongs to another account', 409, 'iap_other_account')
    if (!obfuscated && !userId) throw new GooglePlayError('This purchase is not linked to a WABEK account', 409, 'iap_other_account')
    userId = p.verifyingUserId
  } else if (userId && obfuscated && obfuscated !== googleAccountHash(userId)) {
    console.warn('[google-iap] account hash mismatch on a known token — ignored')
    return { outcome: 'ignored', userId: null, subscriptionId: null, planId: null, state }
  }

  const rootId = row?.root_id || linkedRow?.root_id || googleSubscriptionId(linkedToken || p.purchaseToken)
  if (!userId) {
    // Not verified by the app yet (a notification can arrive first): the app's verify call links it.
    return { outcome: 'unlinked', userId: null, subscriptionId: rootId, planId: null, state }
  }

  // ── Double billing guard (new purchases from the app only) ───────────────
  const liveState = state.status === 'active' || state.status === 'trialing' || state.status === 'past_due'
  if (p.verifyingUserId && !row && liveState) {
    const other = await otherLiveBilling(db, userId, rootId)
    if (other) {
      // Not acknowledged → Google Play refunds it automatically within 3 days.
      throw new GooglePlayError(`Your plan is already billed elsewhere (${other}).`, 409, `managed_by_${other}`)
    }
  }

  // ── Record the token (and the chain) ─────────────────────────────────────
  const record = {
    token_hash: tokenHash,
    purchase_token: p.purchaseToken,
    root_id: rootId,
    user_id: userId,
    product_id: state.productId,
    base_plan_id: state.basePlanId,
    linked_token_hash: linkedHash,
    state: sub.subscriptionState,
    expires_at: state.expiresAt ? new Date(state.expiresAt).toISOString() : null,
    auto_renew: state.autoRenew,
    acknowledged: state.acknowledged || !!row?.acknowledged,
    test_purchase: state.test,
    latest_order_id: sub.latestOrderId || null,
    updated_at: new Date().toISOString(),
  }
  const { error: upErr } = await db.from('google_play_purchases').upsert(record, { onConflict: 'token_hash' })
  if (upErr) throw new Error(`google_play_purchases write failed: ${upErr.message}`)
  if (linkedHash && linkedHash !== tokenHash) {
    await db.from('google_play_purchases').update({ superseded_by: tokenHash, updated_at: new Date().toISOString() })
      .eq('token_hash', linkedHash)
  }

  // A token replaced by an upgrade / downgrade: its own expiry must not end the new plan.
  if (row?.superseded_by) return { outcome: 'superseded', userId, subscriptionId: rootId, planId: null, state }
  if (state.status === null) return { outcome: 'pending', userId, subscriptionId: rootId, planId: null, state }
  if (!state.plan || !state.cycle) throw new GooglePlayError('Unknown product', 400, 'iap_unknown_product')

  const planId = await planIdFor(db, state.plan)
  if (!planId) throw new GooglePlayError('Plan not found', 500, 'plan_not_found')

  const nowSec = Math.floor((p.now ?? Date.now()) / 1000)
  await applySubscriptionState(db, {
    userId,
    planId,
    sub: {
      id: rootId,
      current_period_start: state.startAt ? Math.floor(state.startAt / 1000) : nowSec,
      current_period_end: state.expiresAt ? Math.floor(state.expiresAt / 1000) : nowSec,
      cancel_at_period_end: state.autoRenew === false,
    },
    status: state.status,
    cycle: state.cycle,
  })

  // Acknowledge (Play refunds purchases left unacknowledged for 3 days).
  if (!record.acknowledged && liveState && state.productId) {
    try {
      await acknowledgeSubscription(state.productId, p.purchaseToken, fetchImpl)
      await db.from('google_play_purchases').update({ acknowledged: true }).eq('token_hash', tokenHash)
    } catch (e) {
      // Retried on the next notification / verify; the plan is already applied.
      console.error('[google-iap] acknowledge failed:', e instanceof Error ? e.message : e)
    }
  }
  return { outcome: 'applied', userId, subscriptionId: rootId, planId, state }
}

/** Re-read the latest token of a google:<root> subscription (daily expiry check). */
export async function refreshGoogleSubscription(db: DB, subscriptionId: string, fetchImpl: typeof fetch = fetch): Promise<GoogleApplyResult | null> {
  const { data } = await db.from('google_play_purchases').select('purchase_token')
    .eq('root_id', subscriptionId).is('superseded_by', null).order('updated_at', { ascending: false }).limit(1)
  const token = (data || [])[0]?.purchase_token as string | undefined
  if (!token) return null
  return applyGooglePurchase(db, { purchaseToken: token, fetchImpl })
}

export { GOOGLE_PLAY_PACKAGE }
