import Stripe from 'stripe'
import { supabaseAdmin } from './supabase'
import { isMissingDbObject, warnMissingOnce } from './db-compat'
import { checkPlanFeature } from './middleware'
import * as pgHooks from './platform-growth/hooks'
import {
  loadOwnStripeRow, ownKeysCustomer, ownStripeState, parseOwnKeysSubscriptionId, resellerOwnStripe, stripeErrorSummary,
} from './reseller-stripe'
import { reverseResellerEarning } from './reseller-reversal'

type DB = ReturnType<typeof supabaseAdmin>
export type BillingCycle = 'monthly' | 'yearly'

/**
 * Error whose message is safe to show to the end user. `code` is a stable
 * error code the dashboard translates (locales/dashboard/api-errors.ts).
 */
export class BillingError extends Error {
  status: number
  code: string
  extra?: Record<string, unknown>
  constructor(message: string, status = 400, code = 'billing_error', extra?: Record<string, unknown>) {
    super(message)
    this.status = status
    this.code = code
    this.extra = extra
  }
}

export function getStripe(): Stripe {
  const key = process.env.STRIPE_SECRET_KEY
  if (!key) throw new BillingError('Stripe is not configured. Ask the admin to add Stripe keys.', 400, 'stripe_not_configured')
  return new Stripe(key, { apiVersion: '2023-10-16' })
}

const iso = (unix: number | null | undefined) => (unix ? new Date(unix * 1000).toISOString() : null)
const round2 = (n: number) => Math.round(n * 100) / 100

// ── Money ─────────────────────────────────────────────────────────────────────

/** Currencies Stripe charges in whole units (no cents): amount 100 = 100, not 1.00. */
const ZERO_DECIMAL_CURRENCIES = new Set([
  'bif', 'clp', 'djf', 'gnf', 'jpy', 'kmf', 'krw', 'mga', 'pyg', 'rwf', 'ugx', 'vnd', 'vuv', 'xaf', 'xof', 'xpf',
])

/** Decimal amount → Stripe's smallest currency unit (zero-decimal safe). */
export function toMinorUnits(amount: number, currency: string): number {
  return ZERO_DECIMAL_CURRENCIES.has(String(currency || '').toLowerCase()) ? Math.round(amount) : Math.round(amount * 100)
}

/** Stripe's smallest currency unit → decimal amount (zero-decimal safe). */
export function fromMinorUnits(minor: number, currency: string): number {
  return ZERO_DECIMAL_CURRENCIES.has(String(currency || '').toLowerCase()) ? minor : round2(minor / 100)
}

/**
 * Reseller plans are priced in USD only: reseller earnings are computed
 * against the platform's USD base prices, and there is no FX conversion.
 */
export const RESELLER_CURRENCY = 'USD'
export const isResellerCurrency = (c: unknown) => String(c || RESELLER_CURRENCY).toUpperCase() === RESELLER_CURRENCY

/**
 * Base (platform) price of a plan for a cycle — the floor of a reseller price
 * on platform billing and the platform's share in reseller earnings.
 */
export function basePlanPrice(plan: { price_monthly?: unknown; price_yearly?: unknown } | null | undefined, cycle: BillingCycle): number {
  const monthly = Number(plan?.price_monthly || 0)
  if (cycle === 'yearly') return Number(plan?.price_yearly) > 0 ? Number(plan?.price_yearly) : monthly * 12
  return monthly
}

/**
 * Whether a reseller may sell NEW subscriptions: approved (and not revoked /
 * rejected), account active, and on a plan that includes reselling.
 * Renewals of subscriptions that already exist do not depend on this.
 */
export async function resellerCanSell(db: ReturnType<typeof supabaseAdmin>, resellerId: string): Promise<boolean> {
  try {
    const { data: profile, error } = await db.from('reseller_profiles').select('*').eq('user_id', resellerId).maybeSingle()
    if (error) { console.error('[stripe] reseller profile lookup failed:', error.message); return false }
    if (!profile?.is_approved) return false
    // approval_status (038) — absent before the migration.
    if (profile.approval_status && profile.approval_status !== 'approved') return false
    const { data: u } = await db.from('users').select('is_active').eq('id', resellerId).maybeSingle()
    if (!u || u.is_active === false) return false
    return await checkPlanFeature(resellerId, 'allow_reseller')
  } catch (e) {
    console.error('[stripe] reseller check failed:', (e as Error).message)
    return false
  }
}

// subscriptions.status CHECK: active | cancelled | past_due | trialing | paused (028)
export function mapStripeStatus(s: Stripe.Subscription.Status): 'active' | 'trialing' | 'past_due' | 'cancelled' | 'paused' {
  switch (s) {
    case 'active': return 'active'
    case 'trialing': return 'trialing'
    case 'past_due':
    case 'unpaid':
    case 'incomplete': return 'past_due'
    case 'paused': return 'paused'
    case 'canceled':
    case 'incomplete_expired':
    default: return 'cancelled'
  }
}

/** Statuses for which a Stripe subscription is still considered live/billing. */
export const LIVE_SUB_STATUSES = ['active', 'trialing', 'past_due'] as const

/** App Store subscriptions are stored as `apple:<originalTransactionId>` (lib/apple-iap.ts). */
export function isAppleSubscriptionId(id: unknown): boolean {
  return typeof id === 'string' && id.startsWith('apple:')
}

/** Google Play subscriptions are stored as `google:<hash of the root purchase token>` (lib/store-iap/google-state.ts). */
export function isGoogleSubscriptionId(id: unknown): boolean {
  return typeof id === 'string' && id.startsWith('google:')
}

/** A store-billed (App Store / Google Play) subscription: only the store can change or cancel it. */
export function storeManagedError(id: unknown): BillingError | null {
  if (isAppleSubscriptionId(id)) return new BillingError('Your subscription is managed in the App Store.', 409, 'managed_by_app_store')
  if (isGoogleSubscriptionId(id)) return new BillingError('Your subscription is managed in Google Play.', 409, 'managed_by_google_play')
  return null
}

export type LiveSubscription = {
  id: string
  stripe_subscription_id: string | null
  status: string
  stripe_account_id?: string | null
  cancel_at_period_end?: boolean | null
}

/** The user's live paid subscription (Stripe or App Store), if any. */
export async function findLiveSubscription(db: DB, userId: string): Promise<LiveSubscription | null> {
  const { data, error } = await db.from('subscriptions')
    .select('*')
    .eq('user_id', userId)
    .not('stripe_subscription_id', 'is', null)
    .in('status', [...LIVE_SUB_STATUSES])
    .order('created_at', { ascending: false })
    .limit(1)
  if (error) {
    console.error('[stripe] live subscription lookup failed:', error.message)
    throw new BillingError('Payment provider error. Please try again later.', 500, 'server_error')
  }
  return (data?.[0] as LiveSubscription | undefined) || null
}

/** Refuse a second concurrent subscription (would double-bill). */
async function assertNoLiveSubscription(db: DB, userId: string): Promise<void> {
  const live = await findLiveSubscription(db, userId)
  if (!live) return
  const store = storeManagedError(live.stripe_subscription_id)
  if (store) throw store
  throw new BillingError('You already have an active subscription. Use "Manage billing" to change or cancel it.', 409, 'already_subscribed')
}

/** Stripe customer of the user on the platform account (created on first use). */
async function platformCustomer(stripe: Stripe, db: DB, userId: string, email: string): Promise<string> {
  const { data: user, error: userErr } = await db.from('users')
    .select('stripe_customer_id').eq('id', userId).single()
  if (userErr) console.error('[stripe] user lookup failed:', userErr.message)
  let customerId = user?.stripe_customer_id as string | null | undefined
  if (!customerId) {
    const customer = await stripe.customers.create({ email, metadata: { userId } })
    customerId = customer.id
    const { error } = await db.from('users').update({ stripe_customer_id: customerId }).eq('id', userId)
    if (error) console.error('[stripe] saving stripe_customer_id failed:', error.message)
  }
  return customerId
}

/** Stripe customer of the user on a connected (reseller) account — found by metadata, else created. */
async function connectCustomer(stripe: Stripe, accountId: string, userId: string, email: string): Promise<string> {
  const opts = { stripeAccount: accountId }
  const list = await stripe.customers.list({ email, limit: 20 }, opts)
  const mine = list.data.find(c => c.metadata?.userId === userId)
  if (mine) return mine.id
  const created = await stripe.customers.create({ email, metadata: { userId } }, opts)
  return created.id
}

/**
 * A recurring Price for (product name, amount, currency, interval), reused
 * through its lookup_key instead of creating a new Price on every click.
 */
async function recurringPrice(stripe: Stripe, p: {
  lookupKey: string
  currency: string
  unitAmount: number
  interval: 'month' | 'year'
  productName: string
  planId: string
}, stripeAccount?: string | null): Promise<string> {
  const opts = stripeAccount ? { stripeAccount } : undefined
  const found = await stripe.prices.list({ lookup_keys: [p.lookupKey], active: true, limit: 1 }, opts)
  const hit = found.data.find(x => x.unit_amount === p.unitAmount && x.currency === p.currency && x.recurring?.interval === p.interval)
  if (hit) return hit.id
  const price = await stripe.prices.create({
    currency: p.currency,
    unit_amount: p.unitAmount,
    recurring: { interval: p.interval },
    lookup_key: p.lookupKey,
    transfer_lookup_key: true,
    metadata: { wabek_plan_id: p.planId },
    product_data: { name: p.productName.slice(0, 250) || 'Plan', metadata: { wabek_plan_id: p.planId } },
  }, opts)
  return price.id
}

/** A "<pct>% off the first payment" coupon, reused by id. */
async function firstPaymentCoupon(stripe: Stripe, pct: number, stripeAccount?: string | null): Promise<string> {
  const opts = stripeAccount ? { stripeAccount } : undefined
  const id = `wabek_first_${Math.round(pct * 100)}`
  try {
    const c = await stripe.coupons.retrieve(id, undefined, opts)
    if (c && !(c as { deleted?: boolean }).deleted && c.valid) return c.id
  } catch (e) {
    if ((e as { code?: string })?.code !== 'resource_missing') throw e
  }
  const c = await stripe.coupons.create({ id, percent_off: pct, duration: 'once', name: `${pct}% off the first payment` }, opts)
  return c.id
}

// ── Checkout / portal ─────────────────────────────────────────────────────────

/**
 * Creates a platform checkout session. The Stripe price is always chosen
 * server-side from the plan row + billing cycle; client-supplied price ids are
 * never trusted.
 */
export async function createCheckoutSession(params: {
  userId: string
  email: string
  planId: string
  billingCycle: BillingCycle
  successUrl: string
  cancelUrl: string
}): Promise<Stripe.Checkout.Session> {
  const db = supabaseAdmin()

  const { data: plan, error: planErr } = await db.from('plans')
    .select('id, name, is_active, stripe_price_id_monthly, stripe_price_id_yearly')
    .eq('id', params.planId).maybeSingle()
  if (planErr) console.error('[stripe] plan lookup failed:', planErr.message)
  if (!plan || plan.is_active === false) throw new BillingError('Plan not found', 404, 'plan_not_found')

  const priceId = params.billingCycle === 'yearly' ? plan.stripe_price_id_yearly : plan.stripe_price_id_monthly
  if (!priceId) {
    throw params.billingCycle === 'yearly'
      ? new BillingError('This plan has no yearly price.', 400, 'yearly_not_available')
      : new BillingError('No Stripe price for this plan and billing cycle. Ask the admin to sync plans with Stripe.', 400, 'no_stripe_price')
  }

  const stripe = getStripe()
  await assertNoLiveSubscription(db, params.userId)

  const { data: user } = await db.from('users').select('referred_by').eq('id', params.userId).maybeSingle()
  const customerId = await platformCustomer(stripe, db, params.userId, params.email)

  const meta = {
    userId: params.userId,
    planId: plan.id,
    billingCycle: params.billingCycle,
    resellerId: user?.referred_by || '',
  }

  return stripe.checkout.sessions.create({
    customer: customerId,
    client_reference_id: params.userId,
    payment_method_types: ['card'],
    mode: 'subscription',
    line_items: [{ price: priceId, quantity: 1 }],
    success_url: params.successUrl,
    cancel_url: params.cancelUrl,
    metadata: meta,
    subscription_data: { metadata: meta },
    allow_promotion_codes: true,
  })
}

// ── Reseller billing ──────────────────────────────────────────────────────────
//
// A customer who signed up through a reseller (users.referred_by) sees the
// reseller's plans and prices when the reseller is approved and has active
// reseller plans. Who charges (first match):
//   'own_keys' — the reseller saved and verified their OWN Stripe API keys
//                (lib/reseller-stripe.ts): the checkout runs on the reseller's
//                Stripe account with their key; their webhook
//                (/api/reseller/stripe-webhook/<token>) syncs it. Connect is
//                not used; no platform fee / reseller earning is recorded (the
//                money is already the reseller's);
//   'connect'  — LEGACY. The reseller connected Stripe (payment_method
//                stripe_own/both): direct charge on the reseller's account
//                with no application fee, so the platform collects nothing
//                and no reseller earning is recorded
//                (/api/reseller/stripe-connect/webhook only syncs the plan).
//                Closed to new resellers; existing ones keep it working;
//   'platform' — otherwise: the platform charges the reseller's price and the
//                reseller earns the difference to the base plan price
//                (invoice.payment_succeeded → recordResellerEarning).
// Either way the price shown is the price charged.

export type ResellerBillingMode = 'own_keys' | 'connect' | 'platform'

export interface ResellerBilling {
  resellerId: string
  mode: ResellerBillingMode
  connectAccountId: string | null
  plans: Record<string, any>[]
}

/** The reseller billing context of a referred customer, or null for normal billing. */
export async function getResellerBilling(db: DB, userId: string): Promise<ResellerBilling | null> {
  const { data: me } = await db.from('users').select('referred_by').eq('id', userId).maybeSingle()
  const resellerId = me?.referred_by as string | null | undefined
  if (!resellerId || resellerId === userId) return null

  const { data: profile } = await db.from('reseller_profiles')
    .select('is_approved, stripe_connect_account_id, payment_method')
    .eq('user_id', resellerId).maybeSingle()
  if (!profile?.is_approved) return null
  // Revoked / suspended / downgraded resellers sell nothing new: their
  // customers see the normal platform plans.
  if (!(await resellerCanSell(db, resellerId))) return null

  const { data: plans, error } = await db.from('reseller_plans')
    .select('*, base_plan:base_plan_id(*)')
    .eq('reseller_id', resellerId)
    .eq('is_active', true)
  if (error) console.error('[stripe] reseller plans lookup failed:', error.message)
  const usable = (plans || []).filter((rp: Record<string, any>) => rp.base_plan && rp.base_plan.is_active !== false)
  if (!usable.length) return null

  // Own keys first. An error reading them (e.g. migration 045 not applied)
  // only means they are not used.
  let ownKeys = false
  try {
    const { row, migrated } = await loadOwnStripeRow(db, { userId: resellerId })
    ownKeys = ownStripeState(row, migrated).active
  } catch (e) {
    console.error('[stripe] reseller own-keys lookup failed:', (e as Error).message)
  }
  if (ownKeys) return { resellerId, mode: 'own_keys', connectAccountId: null, plans: usable }

  const connect = !!profile.stripe_connect_account_id && profile.payment_method !== 'platform'
  return {
    resellerId,
    mode: connect ? 'connect' : 'platform',
    connectAccountId: connect ? profile.stripe_connect_account_id : null,
    plans: usable,
  }
}

/** Longest Stripe trial a reseller subscription may carry (same cap as reseller invites). */
export const MAX_RESELLER_TRIAL_DAYS = 30

/**
 * Checks a subscription that lives on a reseller's Stripe account (own keys
 * or legacy Connect) before it may GRANT a plan. The reseller controls that
 * account, so metadata alone proves nothing. Returns null when the plan may
 * be granted (or the status grants nothing), else a reason for the log.
 *
 * NEW subscription (not yet in `subscriptions`): the reseller must be allowed
 * to sell (resellerCanSell), the price must be one of this reseller's plan
 * prices for this base plan (lookup key from the checkout), in USD, monthly or
 * yearly, at least the reseller plan's current price, and a trial may last
 * at most MAX_RESELLER_TRIAL_DAYS.
 * KNOWN subscription (renewal / update): keeps working as long as it still
 * charges something, whatever the reseller's status or later price changes.
 */
export async function resellerGrantProblem(db: DB, p: {
  resellerId: string
  planId: string
  /** Id as stored in subscriptions.stripe_subscription_id ('rs:…' for own keys). */
  storedSubId: string
  sub: Stripe.Subscription
}): Promise<string | null> {
  const status = mapStripeStatus(p.sub.status)
  if (status !== 'active' && status !== 'trialing') return null

  const item = p.sub.items?.data?.[0]
  const price = item?.price
  const quantity = item?.quantity ?? 1
  if (!price || !(Number(price.unit_amount) > 0) || !(quantity >= 1)) return 'price without an amount'

  const { data: known, error: knownErr } = await db.from('subscriptions').select('id')
    .eq('stripe_subscription_id', p.storedSubId).limit(1)
  if (knownErr) throw new Error(`subscription lookup failed: ${knownErr.message}`)
  if (known?.length) return null

  if (!(await resellerCanSell(db, p.resellerId))) return 'reseller may not sell (not approved, suspended or plan without reselling)'

  if (p.sub.status === 'trialing') {
    const start = Number(p.sub.trial_start || p.sub.start_date || 0)
    const end = Number(p.sub.trial_end || 0)
    if (!end || !start || end - start > MAX_RESELLER_TRIAL_DAYS * 86400 + 3600) return 'trial longer than allowed'
  }

  const interval = price.recurring?.interval
  if ((interval !== 'month' && interval !== 'year') || (price.recurring?.interval_count || 1) !== 1) return 'unsupported billing interval'
  if (String(price.currency || '').toUpperCase() !== RESELLER_CURRENCY) return 'price not in USD'

  const { data: rplans, error } = await db.from('reseller_plans')
    .select('id, custom_price_monthly, custom_price_yearly, currency, is_active')
    .eq('reseller_id', p.resellerId).eq('base_plan_id', p.planId).eq('is_active', true).limit(1)
  if (error) throw new Error(`reseller plan lookup failed: ${error.message}`)
  const rp = rplans?.[0]
  if (!rp) return 'plan not offered by this reseller'
  if (!isResellerCurrency(rp.currency)) return 'reseller plan not priced in USD'
  if (!String(price.lookup_key || '').startsWith(`wabek_rp_${rp.id}_`)) return 'price does not belong to this reseller plan'

  const expected = Number(interval === 'year' ? rp.custom_price_yearly : rp.custom_price_monthly)
  if (!(expected > 0)) return 'no reseller price for this interval'
  if (Number(price.unit_amount) * quantity < toMinorUnits(expected, RESELLER_CURRENCY)) return 'price below the reseller plan price'
  return null
}

/** Reseller plan rows → the plan shape the billing page shows (price = price charged). */
export function resellerPlansForDisplay(rb: ResellerBilling): Record<string, unknown>[] {
  return rb.plans.map(rp => ({
    ...rp.base_plan,
    id: rp.base_plan_id,
    name: rp.custom_name || rp.base_plan?.name,
    price_monthly: Number(rp.custom_price_monthly || 0),
    // No reseller yearly price → no yearly option (the base yearly price is in
    // another currency and is not what this reseller charges).
    price_yearly: Number(rp.custom_price_yearly) > 0 ? Number(rp.custom_price_yearly) : null,
    currency: (rp.currency || 'USD').toUpperCase(),
    // Checkout picks the Stripe price server-side; these only mark the plan purchasable.
    stripe_price_id_monthly: Number(rp.custom_price_monthly) > 0 ? `reseller:${rp.id}:monthly` : null,
    stripe_price_id_yearly: Number(rp.custom_price_yearly) > 0 ? `reseller:${rp.id}:yearly` : null,
    reseller_plan_id: rp.id,
    reseller_id: rb.resellerId,
  }))
}

/** discount_pct of the invite the customer signed up with (first payment only). */
async function inviteDiscountPct(db: DB, resellerId: string, userId: string): Promise<number> {
  const { data: ref } = await db.from('reseller_referrals')
    .select('invite_id, invite_code').eq('reseller_id', resellerId).eq('referred_user_id', userId).maybeSingle()
  if (!ref) return 0
  let q = db.from('reseller_invites').select('discount_pct').eq('reseller_id', resellerId)
  if (ref.invite_id) q = q.eq('id', ref.invite_id)
  else if (ref.invite_code) q = q.eq('code', ref.invite_code)
  else return 0
  const { data: inv } = await q.maybeSingle()
  const pct = Number(inv?.discount_pct || 0)
  return Number.isFinite(pct) && pct > 0 ? Math.min(pct, 100) : 0
}

/** Whether the user ever had a paid (Stripe / App Store) subscription. */
async function hadPaidSubscription(db: DB, userId: string): Promise<boolean> {
  const { data } = await db.from('subscriptions').select('id')
    .eq('user_id', userId).not('stripe_subscription_id', 'is', null).limit(1)
  return !!data?.length
}

export async function createResellerCheckoutSession(params: {
  userId: string
  email: string
  resellerPlanId: string
  billingCycle: BillingCycle
  successUrl: string
  cancelUrl: string
}): Promise<Stripe.Checkout.Session> {
  const db = supabaseAdmin()
  const rb = await getResellerBilling(db, params.userId)
  const rPlan = rb?.plans.find(p => p.id === params.resellerPlanId)
  if (!rb || !rPlan) throw new BillingError('Plan not found', 404, 'plan_not_found')

  // Reseller prices are USD only. A plan saved in another currency before
  // that rule is refused instead of being charged against USD base prices.
  if (!isResellerCurrency(rPlan.currency)) {
    throw new BillingError('This plan can’t be bought right now because it is not priced in US dollars. Please contact your provider.', 409, 'reseller_currency_unsupported')
  }

  const yearly = params.billingCycle === 'yearly'
  const amount = yearly ? Number(rPlan.custom_price_yearly || 0) : Number(rPlan.custom_price_monthly || 0)
  if (!(amount > 0)) {
    throw yearly
      ? new BillingError('This plan has no yearly price.', 400, 'yearly_not_available')
      : new BillingError('Plan not found', 404, 'plan_not_found')
  }

  // Platform billing: the platform must collect at least its own price (a
  // plan saved below it, or one that fell back from own keys / Connect).
  if (rb.mode === 'platform' && amount < basePlanPrice(rPlan.base_plan, params.billingCycle)) {
    console.warn(`[stripe] reseller plan ${rPlan.id} is priced below the base plan — checkout refused`)
    throw new BillingError('This plan can’t be bought right now. Please contact your provider.', 409, 'reseller_price_below_base')
  }

  if (rb.mode === 'own_keys') return createOwnKeysCheckoutSession(db, rb, rPlan, amount, params)

  const stripe = getStripe()
  await assertNoLiveSubscription(db, params.userId)

  const account = rb.mode === 'connect' ? rb.connectAccountId : null
  const currency = RESELLER_CURRENCY.toLowerCase()
  const unitAmount = toMinorUnits(amount, currency)
  const interval = yearly ? 'year' : 'month'
  const priceId = await recurringPrice(stripe, {
    lookupKey: `wabek_rp_${rPlan.id}_${interval}_${currency}_${unitAmount}`,
    currency, unitAmount, interval,
    productName: rPlan.custom_name || rPlan.base_plan?.name || 'Plan',
    planId: rPlan.base_plan_id,
  }, account)

  const customerId = account
    ? await connectCustomer(stripe, account, params.userId, params.email)
    : await platformCustomer(stripe, db, params.userId, params.email)

  // Invite discount: first payment only, first paid subscription only. On
  // platform billing the reseller funds it from their margin, so it never
  // takes the price below the platform's base price.
  let discountPct = await inviteDiscountPct(db, rb.resellerId, params.userId)
  if (discountPct > 0 && rb.mode === 'platform') {
    const base = basePlanPrice(rPlan.base_plan, params.billingCycle)
    const maxPct = amount > base ? Math.floor((1 - base / amount) * 10000) / 100 : 0
    discountPct = Math.min(discountPct, maxPct)
  }
  if (discountPct > 0 && await hadPaidSubscription(db, params.userId)) discountPct = 0
  const coupon = discountPct > 0 ? await firstPaymentCoupon(stripe, Math.round(discountPct * 100) / 100, account) : null

  const meta = {
    userId: params.userId,
    planId: rPlan.base_plan_id,          // server-derived, never the client's plan_id
    resellerId: rb.resellerId,
    resellerPlanId: rPlan.id,
    billingCycle: params.billingCycle,
  }
  return stripe.checkout.sessions.create({
    customer: customerId,
    payment_method_types: ['card'],
    mode: 'subscription',
    client_reference_id: params.userId,
    line_items: [{ price: priceId, quantity: 1 }],
    success_url: params.successUrl,
    cancel_url: params.cancelUrl,
    metadata: meta,
    subscription_data: { metadata: meta },
    ...(coupon ? { discounts: [{ coupon }] } : {}),
  }, account ? { stripeAccount: account } : undefined)
}

/**
 * Checkout on the reseller's OWN Stripe account (their secret key): the
 * reseller plan price (Product/Price found by lookup_key on their account),
 * the customer found or created on their account (reseller_customers), the
 * invite discount as a coupon on their account. No platform fee applies.
 */
async function createOwnKeysCheckoutSession(
  db: DB,
  rb: ResellerBilling,
  rPlan: Record<string, any>,
  amount: number,
  params: { userId: string; email: string; billingCycle: BillingCycle; successUrl: string; cancelUrl: string },
): Promise<Stripe.Checkout.Session> {
  const own = await resellerOwnStripe(db, rb.resellerId, { requireActive: true })
  if (!own) throw new BillingError('Payments are temporarily unavailable. Please try again later.', 503, 'reseller_payments_unavailable')
  const stripe = own.stripe
  await assertNoLiveSubscription(db, params.userId)

  try {
    const yearly = params.billingCycle === 'yearly'
    const currency = RESELLER_CURRENCY.toLowerCase()
    const unitAmount = toMinorUnits(amount, currency)
    const interval = yearly ? 'year' : 'month'
    const priceId = await recurringPrice(stripe, {
      lookupKey: `wabek_rp_${rPlan.id}_${interval}_${currency}_${unitAmount}`,
      currency, unitAmount, interval,
      productName: rPlan.custom_name || rPlan.base_plan?.name || 'Plan',
      planId: rPlan.base_plan_id,
    })

    const customerId = await ownKeysCustomer(stripe, db, { resellerId: rb.resellerId, userId: params.userId, email: params.email })

    // A subscription the webhook has not delivered yet (or missed) must not
    // be doubled: check the reseller's account too.
    const subs = await stripe.subscriptions.list({ customer: customerId, status: 'all', limit: 20 })
    if (subs.data.some(s => s.status === 'active' || s.status === 'trialing' || s.status === 'past_due')) {
      throw new BillingError('You already have an active subscription. Use "Manage billing" to change or cancel it.', 409, 'already_subscribed')
    }

    // Invite discount: first payment of the first paid subscription only.
    // The reseller funds it entirely (no platform price floor on own keys).
    let discountPct = await inviteDiscountPct(db, rb.resellerId, params.userId)
    if (discountPct > 0 && await hadPaidSubscription(db, params.userId)) discountPct = 0
    const coupon = discountPct > 0 ? await firstPaymentCoupon(stripe, Math.round(discountPct * 100) / 100) : null

    const meta = {
      wabek_user_id: params.userId,
      wabek_plan_id: rPlan.base_plan_id,      // server-derived, never the client's plan_id
      wabek_reseller_plan_id: rPlan.id,
      reseller_id: rb.resellerId,
      cycle: params.billingCycle,
    }
    return await stripe.checkout.sessions.create({
      customer: customerId,
      mode: 'subscription',
      client_reference_id: params.userId,
      line_items: [{ price: priceId, quantity: 1 }],
      success_url: params.successUrl,
      cancel_url: params.cancelUrl,
      metadata: meta,
      subscription_data: { metadata: meta },
      ...(coupon ? { discounts: [{ coupon }] } : {}),
    })
  } catch (e) {
    if (e instanceof BillingError) throw e
    // Errors from the reseller's account (key revoked, missing permission,
    // unsupported currency, ...) are the reseller's to fix; never echo them.
    console.error(`[stripe] own-keys checkout for reseller ${rb.resellerId} failed:`, stripeErrorSummary(e))
    throw new BillingError('Payments are temporarily unavailable. Please try again later.', 503, 'reseller_payments_unavailable')
  }
}

/** Portal on the reseller's own account; no portal configuration → offer cancelling here. */
async function ownKeysPortalSession(db: DB, sid: string, returnUrl: string): Promise<Stripe.BillingPortal.Session> {
  const parsed = parseOwnKeysSubscriptionId(sid)!
  const own = await resellerOwnStripe(db, parsed.resellerId, { requireActive: false })
  if (!own) throw new BillingError('Online billing management is not available for this subscription.', 409, 'portal_unavailable', { can_cancel: false })
  try {
    const sub = await own.stripe.subscriptions.retrieve(parsed.subId)
    const customer = typeof sub.customer === 'string' ? sub.customer : sub.customer.id
    return await own.stripe.billingPortal.sessions.create({ customer, return_url: returnUrl })
  } catch (e) {
    console.error(`[stripe] own-keys portal for reseller ${parsed.resellerId} failed:`, stripeErrorSummary(e))
    throw new BillingError('Online billing management is not available for this subscription.', 409, 'portal_unavailable', { can_cancel: true })
  }
}

/**
 * Where a Stripe subscription lives: the platform account (null) or a
 * reseller's connected account. Uses subscriptions.stripe_account_id (043)
 * when stored, else asks the referring reseller's connected account.
 */
async function subscriptionAccount(stripe: Stripe, db: DB, userId: string, sub: LiveSubscription): Promise<string | null> {
  if (sub.stripe_account_id) return sub.stripe_account_id
  const { data: me } = await db.from('users').select('referred_by').eq('id', userId).maybeSingle()
  if (!me?.referred_by) return null
  const { data: rp } = await db.from('reseller_profiles').select('stripe_connect_account_id').eq('user_id', me.referred_by).maybeSingle()
  const acct = rp?.stripe_connect_account_id as string | null | undefined
  if (!acct || !sub.stripe_subscription_id) return null
  try {
    await stripe.subscriptions.retrieve(sub.stripe_subscription_id, undefined, { stripeAccount: acct })
    return acct
  } catch {
    return null
  }
}

/**
 * Stripe customer portal for the user's subscription — on the platform
 * account, or on the reseller's connected account for Connect subscriptions.
 * App Store subscriptions are refused (managed in the App Store).
 */
export async function createPortalSession(params: { userId: string; returnUrl: string }): Promise<Stripe.BillingPortal.Session> {
  const db = supabaseAdmin()

  const live = await findLiveSubscription(db, params.userId)
  const store = live ? storeManagedError(live.stripe_subscription_id) : null
  if (store) throw store
  // Billed with the reseller's own Stripe keys.
  if (live?.stripe_subscription_id && parseOwnKeysSubscriptionId(live.stripe_subscription_id)) {
    return ownKeysPortalSession(db, live.stripe_subscription_id, params.returnUrl)
  }
  const stripe = getStripe()

  if (live?.stripe_subscription_id) {
    const account = await subscriptionAccount(stripe, db, params.userId, live)
    if (account) {
      try {
        const sub = await stripe.subscriptions.retrieve(live.stripe_subscription_id, undefined, { stripeAccount: account })
        const customer = typeof sub.customer === 'string' ? sub.customer : sub.customer.id
        return await stripe.billingPortal.sessions.create({ customer, return_url: params.returnUrl }, { stripeAccount: account })
      } catch (e) {
        console.error('[stripe] connect portal failed:', (e as Error).message)
        // The reseller has not set up a customer portal: offer cancelling here.
        throw new BillingError('Online billing management is not available for this subscription.', 409, 'portal_unavailable', { can_cancel: true })
      }
    }
  }

  const { data: user } = await db.from('users').select('stripe_customer_id').eq('id', params.userId).single()
  if (!user?.stripe_customer_id) throw new BillingError('No billing account found for this user', 404, 'no_billing_account')
  return stripe.billingPortal.sessions.create({ customer: user.stripe_customer_id, return_url: params.returnUrl })
}

/** Cancel the user's Stripe subscription at the end of the paid period (platform or Connect). */
export async function cancelAtPeriodEnd(params: { userId: string }): Promise<{ current_period_end: string | null }> {
  const db = supabaseAdmin()
  const live = await findLiveSubscription(db, params.userId)
  if (!live?.stripe_subscription_id) throw new BillingError('No active subscription', 404, 'no_subscription')
  const store = storeManagedError(live.stripe_subscription_id)
  if (store) throw store
  let sub: Stripe.Subscription
  const own = parseOwnKeysSubscriptionId(live.stripe_subscription_id)
  if (own) {
    // On the reseller's own Stripe account (works without a billing portal).
    const client = await resellerOwnStripe(db, own.resellerId, { requireActive: false })
    if (!client) throw new BillingError('Payments are temporarily unavailable. Please try again later.', 503, 'reseller_payments_unavailable')
    sub = await client.stripe.subscriptions.update(own.subId, { cancel_at_period_end: true })
  } else {
    const stripe = getStripe()
    const account = await subscriptionAccount(stripe, db, params.userId, live)
    sub = await stripe.subscriptions.update(live.stripe_subscription_id, { cancel_at_period_end: true }, account ? { stripeAccount: account } : undefined)
  }
  const { error } = await db.from('subscriptions')
    .update({ cancel_at_period_end: true, updated_at: new Date().toISOString() })
    .eq('user_id', params.userId).eq('stripe_subscription_id', live.stripe_subscription_id)
  if (error) console.error('[stripe] local cancel flag failed:', error.message)
  return { current_period_end: iso(sub.current_period_end) }
}

/**
 * Cancels a Stripe subscription immediately (used by admin plan removal): on
 * the platform account or — for 'rs:<reseller>:<sub>' ids — on the reseller's
 * own Stripe account with their key.
 */
export async function cancelStripeSubscription(subscriptionId: string): Promise<void> {
  const own = parseOwnKeysSubscriptionId(subscriptionId)
  let stripe: Stripe
  let id = subscriptionId
  if (own) {
    const client = await resellerOwnStripe(supabaseAdmin(), own.resellerId, { requireActive: false })
    if (!client) throw new Error('reseller Stripe keys unavailable')
    stripe = client.stripe
    id = own.subId
  } else {
    stripe = getStripe()
  }
  try {
    await stripe.subscriptions.cancel(id)
  } catch (e) {
    // Already cancelled / missing is fine; anything else is surfaced.
    const code = (e as { code?: string })?.code
    if (code !== 'resource_missing') throw e
  }
}

/** Minimal status read used by the expiry cron (supports Connect accounts). */
export async function fetchSubscriptionState(
  subscriptionId: string,
  stripeAccount?: string
): Promise<{ status: Stripe.Subscription.Status; current_period_end: number } | null> {
  const own = parseOwnKeysSubscriptionId(subscriptionId)
  if (own) {
    // Reseller's own account. Keys removed → throw (the cron keeps the plan, never guesses).
    const client = await resellerOwnStripe(supabaseAdmin(), own.resellerId, { requireActive: false })
    if (!client) throw new Error('reseller Stripe keys unavailable')
    try {
      const sub = await client.stripe.subscriptions.retrieve(own.subId)
      return { status: sub.status, current_period_end: sub.current_period_end }
    } catch (e) {
      if ((e as { code?: string })?.code === 'resource_missing') return null
      throw e
    }
  }
  const stripe = getStripe()
  try {
    const sub = await stripe.subscriptions.retrieve(subscriptionId, undefined, stripeAccount ? { stripeAccount } : undefined)
    return { status: sub.status, current_period_end: sub.current_period_end }
  } catch (e) {
    if ((e as { code?: string })?.code === 'resource_missing') return null
    throw e
  }
}

// ── Webhook ───────────────────────────────────────────────────────────────────

const HANDLED_EVENTS = new Set([
  'checkout.session.completed',
  'invoice.payment_succeeded',
  'customer.subscription.updated',
  'customer.subscription.deleted',
  'customer.subscription.paused',
  'customer.subscription.resumed',
  // Platform growth: affiliate commission reversal / marketplace refunds (lib/platform-growth/hooks.ts)
  'charge.refunded',
  'charge.dispute.created',
  // Reseller earnings: a dispute that is won gives the earning back
  'charge.dispute.closed',
])

export type WebhookOutcome = 'processed' | 'duplicate' | 'ignored'

/**
 * Processes a verified Stripe event. Deterministic problems (unknown user,
 * unknown price, invoice without subscription, ...) are logged and treated as
 * handled so Stripe does not retry forever. Only unexpected/transient errors
 * throw (and un-claim the event so a Stripe retry can process it).
 */
export async function handleWebhookEvent(event: Stripe.Event): Promise<WebhookOutcome> {
  // Events from connected accounts are handled by /api/reseller/stripe-connect/webhook.
  if (event.account) return 'ignored'
  if (!HANDLED_EVENTS.has(event.type)) return 'ignored'

  const db = supabaseAdmin()
  const claim = await claimEvent(db, event.id)
  if (claim === 'duplicate') return 'duplicate'

  try {
    await processEvent(db, event, claim === 'claimed')
    return 'processed'
  } catch (e) {
    if (claim === 'claimed') {
      const { error } = await db.from('processed_stripe_events').delete().eq('id', event.id)
      if (error) console.error('[stripe] could not release event claim:', error.message)
    }
    throw e
  }
}

async function claimEvent(db: DB, id: string): Promise<'claimed' | 'duplicate' | 'unavailable'> {
  const { error } = await db.from('processed_stripe_events').insert({ id })
  if (!error) return 'claimed'
  if (error.code === '23505') return 'duplicate'
  // Missing table (migration 027/028 not applied) or a transient error:
  // process the event normally, without the dedupe claim.
  if (isMissingDbObject(error)) warnMissingOnce('processed_stripe_events', error)
  else console.error('[stripe] processed_stripe_events unavailable:', error.message)
  return 'unavailable'
}

async function processEvent(db: DB, event: Stripe.Event, idempotent: boolean): Promise<void> {
  const stripe = getStripe()

  switch (event.type) {
    case 'checkout.session.completed': {
      const session = event.data.object as Stripe.Checkout.Session
      if (session.mode === 'payment' && session.metadata?.kind === 'marketplace') return pgHooks.onMarketplaceCheckout(db, session)
      if (session.mode !== 'subscription' || !session.subscription) return
      const subId = typeof session.subscription === 'string' ? session.subscription : session.subscription.id
      const sub = await stripe.subscriptions.retrieve(subId, { expand: ['items.data.price'] })
      const userId = await resolveUserId(db, sub.customer, session.metadata?.userId || session.client_reference_id || sub.metadata?.userId)
      if (!userId) { console.error(`[stripe] ${event.id}: no user for checkout ${session.id}`); return }
      await syncSubscription(stripe, db, sub, userId)
      // Earnings are recorded from invoice.payment_succeeded only.
      return
    }

    case 'invoice.payment_succeeded': {
      const invoice = event.data.object as Stripe.Invoice
      if (!invoice.subscription) return // one-off invoice — nothing to sync
      const subId = typeof invoice.subscription === 'string' ? invoice.subscription : invoice.subscription.id
      const sub = await stripe.subscriptions.retrieve(subId, { expand: ['items.data.price'] })
      const userId = await resolveUserId(db, sub.customer, sub.metadata?.userId)
      if (!userId) { console.error(`[stripe] ${event.id}: no user for subscription ${sub.id}`); return }
      const synced = await syncSubscription(stripe, db, sub, userId)

      if (invoice.amount_paid > 0 && synced?.planId) {
        // Without the processed_stripe_events claim (`idempotent` false,
        // migration 027/028 not applied), recordResellerEarning still skips
        // an invoice it already recorded (payment_ref lookup), so a Stripe
        // retry cannot credit twice.
        if (!idempotent) console.warn(`[stripe] ${event.id}: no event claim — relying on the payment_ref check for the reseller earning`)
        await trackResellerEarning(db, {
          userId,
          fallbackResellerId: sub.metadata?.resellerId || null,
          planId: synced.planId,
          cycle: synced.cycle,
          amountCents: invoice.amount_paid,
          currency: invoice.currency,
          paymentRef: invoice.id,
        })
        await pgHooks.onPlatformInvoicePaid(db, { userId, invoice, planId: synced.planId })
      }
      return
    }

    case 'charge.refunded':
    case 'charge.dispute.created':
    case 'charge.dispute.closed': {
      let charge: Stripe.Charge
      let dispute: Stripe.Dispute | null = null
      if (event.type === 'charge.refunded') charge = event.data.object as Stripe.Charge
      else {
        // Read again: "created" may arrive after "closed".
        dispute = await stripe.disputes.retrieve((event.data.object as Stripe.Dispute).id)
        charge = typeof dispute.charge === 'string' ? await stripe.charges.retrieve(dispute.charge) : dispute.charge
      }
      await reverseResellerEarning(db, charge, dispute)
      if (event.type === 'charge.dispute.closed') return
      // Platform growth: reverse affiliate commissions / refund marketplace revenue (never throws).
      await pgHooks.onChargeReversed(db, { kind: event.type === 'charge.refunded' ? 'refund' : 'dispute', charge })
      return
    }

    case 'customer.subscription.updated':
    case 'customer.subscription.deleted':
    case 'customer.subscription.paused':
    case 'customer.subscription.resumed': {
      const evSub = event.data.object as Stripe.Subscription
      // Re-read to avoid acting on an out-of-order event payload.
      let sub: Stripe.Subscription
      try {
        sub = await stripe.subscriptions.retrieve(evSub.id, { expand: ['items.data.price'] })
      } catch (e) {
        if ((e as { code?: string })?.code !== 'resource_missing') throw e
        sub = evSub
      }
      const userId = await resolveUserId(db, sub.customer, sub.metadata?.userId)
      if (!userId) { console.error(`[stripe] ${event.id}: no user for subscription ${sub.id}`); return }
      await syncSubscription(stripe, db, sub, userId)
      return
    }
  }
}

async function resolveUserId(db: DB, customer: string | Stripe.Customer | Stripe.DeletedCustomer | null, metaUserId?: string | null): Promise<string | null> {
  const customerId = typeof customer === 'string' ? customer : customer?.id
  if (customerId) {
    const { data, error } = await db.from('users').select('id').eq('stripe_customer_id', customerId).maybeSingle()
    if (error) console.error('[stripe] user by customer lookup failed:', error.message)
    if (data?.id) return data.id
  }
  if (metaUserId) {
    const { data, error } = await db.from('users').select('id, stripe_customer_id').eq('id', metaUserId).maybeSingle()
    if (error) console.error('[stripe] user by id lookup failed:', error.message)
    if (data?.id && (!data.stripe_customer_id || data.stripe_customer_id === customerId)) return data.id
  }
  return null
}

type PlanRow = { id: string; price_monthly: number | null; price_yearly: number | null }

/** Maps a Stripe price to our plan. Never uses client-influenced metadata. */
async function resolvePlanFromPrice(stripe: Stripe, db: DB, price: Stripe.Price | undefined | null): Promise<PlanRow | null> {
  if (!price?.id) return null
  const cols = 'id, price_monthly, price_yearly'

  if (/^[A-Za-z0-9_]+$/.test(price.id)) {
    const { data, error } = await db.from('plans').select(cols)
      .or(`stripe_price_id_monthly.eq.${price.id},stripe_price_id_yearly.eq.${price.id}`)
      .limit(1).maybeSingle()
    if (error) console.error('[stripe] plan by price lookup failed:', error.message)
    if (data) return data as PlanRow
  }

  // Prices/products created by /api/admin/sync-stripe carry wabek_plan_id.
  let planId = price.metadata?.wabek_plan_id || null
  if (!planId && price.product) {
    try {
      const product = typeof price.product === 'string' ? await stripe.products.retrieve(price.product) : price.product
      if (!('deleted' in product && product.deleted)) planId = (product as Stripe.Product).metadata?.wabek_plan_id || null
    } catch (e) {
      console.error('[stripe] product lookup failed:', (e as Error).message)
    }
  }
  if (planId) {
    const { data } = await db.from('plans').select(cols).eq('id', planId).maybeSingle()
    if (data) return data as PlanRow
  }
  return null
}

/** Writes the Stripe subscription state to `subscriptions` and the user's plan. */
async function syncSubscription(
  stripe: Stripe,
  db: DB,
  sub: Stripe.Subscription,
  userId: string
): Promise<{ planId: string; cycle: BillingCycle } | null> {
  const price = sub.items?.data?.[0]?.price
  const plan = await resolvePlanFromPrice(stripe, db, price)
  const cycle: BillingCycle = price?.recurring?.interval === 'year' ? 'yearly' : 'monthly'
  const status = mapStripeStatus(sub.status)

  if (!plan) console.error(`[stripe] subscription ${sub.id}: price ${price?.id} does not map to a plan`)
  return applySubscriptionState(db, { userId, planId: plan?.id || null, sub, status, cycle, stripeAccountId: null })
}

/**
 * Writes a (platform or Connect) Stripe subscription's state to
 * `subscriptions` and the user's plan_id / plan_expires_at.
 * `planId` null = keep the plan already on record.
 */
export async function applySubscriptionState(db: DB, p: {
  userId: string
  planId: string | null
  sub: Pick<Stripe.Subscription, 'id' | 'current_period_start' | 'current_period_end' | 'cancel_at_period_end'>
  status: ReturnType<typeof mapStripeStatus>
  cycle: BillingCycle
  /** Connected (reseller) account holding the subscription; omit for the platform. */
  stripeAccountId?: string | null
}): Promise<{ planId: string; cycle: BillingCycle } | null> {
  const { userId, sub, status, cycle } = p
  const { data: user } = await db.from('users').select('plan_id').eq('id', userId).maybeSingle()
  const { data: rows } = await db.from('subscriptions')
    .select('plan_id, stripe_subscription_id, status')
    .eq('user_id', userId).order('created_at', { ascending: false }).limit(1)
  const existing = rows?.[0] || null

  // An old/other subscription ending must not overwrite a different live one
  // (another Stripe subscription, or an admin/gift assignment).
  const isLive = (s: string) => (LIVE_SUB_STATUSES as readonly string[]).includes(s)
  if (existing && existing.stripe_subscription_id !== sub.id &&
      isLive(existing.status) && !isLive(status)) {
    console.warn(`[stripe] ignoring ${status} for ${sub.id}: user has another live subscription`)
    return null
  }

  const planId = p.planId || existing?.plan_id || user?.plan_id || null
  if (!planId) return null

  await upsertSubscriptionRow(db, {
    user_id: userId,
    plan_id: planId,
    stripe_subscription_id: sub.id,
    status,
    billing_cycle: cycle,
    current_period_start: iso(sub.current_period_start) || new Date().toISOString(),
    current_period_end: iso(sub.current_period_end) || new Date().toISOString(),
    cancel_at_period_end: !!sub.cancel_at_period_end,
    updated_at: new Date().toISOString(),
    ...(p.stripeAccountId !== undefined ? { stripe_account_id: p.stripeAccountId } : {}),
  })

  let userUpdate: Record<string, unknown> | null = null
  if (status === 'active' || status === 'trialing') {
    userUpdate = { plan_id: planId, plan_expires_at: iso(sub.current_period_end) }
  } else if (status === 'paused') {
    userUpdate = { plan_expires_at: new Date().toISOString() }
  } else if (status === 'cancelled') {
    // Only drop the plan this subscription granted (not a later gift/admin plan).
    if (!user?.plan_id || user.plan_id === planId) userUpdate = { plan_id: null, plan_expires_at: null }
  }
  // past_due: leave plan_id and plan_expires_at untouched — the expiry cron
  // gives Stripe-billed users a grace period before removing the plan.

  if (userUpdate) {
    const { error } = await db.from('users').update(userUpdate).eq('id', userId)
    if (error) throw new Error(`users update failed: ${error.message}`)
  }
  return { planId, cycle }
}

type SubscriptionRow = {
  user_id: string; plan_id: string; stripe_subscription_id: string | null; status: string
  billing_cycle: BillingCycle; current_period_start: string
  /** null = no end date (a plan the admin gave without one). */
  current_period_end: string | null
  cancel_at_period_end: boolean; updated_at?: string
  /** Connected account of a reseller (Connect) subscription — migration 043. */
  stripe_account_id?: string | null
}

/**
 * Upsert keyed on user_id. Falls back to select+update/insert when the
 * database has no unique index on subscriptions.user_id (pre-028 001 schema).
 */
export async function upsertSubscriptionRow(db: DB, row: SubscriptionRow): Promise<void> {
  const { error } = await db.from('subscriptions').upsert(row, { onConflict: 'user_id' })
  if (!error) return
  // Before migration 043 there is no stripe_account_id column.
  if ('stripe_account_id' in row && isMissingDbObject(error) && /stripe_account_id/.test(error.message || '')) {
    warnMissingOnce('subscriptions.stripe_account_id', error)
    const { stripe_account_id: _acct, ...rest } = row
    return upsertSubscriptionRow(db, rest)
  }
  // Pre-028 001 schema: the status CHECK has no 'paused'. Store it as
  // past_due (closest pre-028 state); the user's plan update is unaffected.
  if (error.code === '23514' && row.status === 'paused') {
    warnMissingOnce("subscriptions.status 'paused'", error)
    return upsertSubscriptionRow(db, { ...row, status: 'past_due' })
  }
  if (error.code !== '42P10' && !/unique or exclusion constraint/i.test(error.message)) {
    throw new Error(`subscriptions upsert failed: ${error.message}`)
  }
  const { data: rows } = await db.from('subscriptions').select('id')
    .eq('user_id', row.user_id).order('created_at', { ascending: false }).limit(1)
  const existingId = rows?.[0]?.id
  const res = existingId
    ? await db.from('subscriptions').update(row).eq('id', existingId)
    : await db.from('subscriptions').insert(row)
  if (res.error) throw new Error(`subscriptions write failed: ${res.error.message}`)
}

async function trackResellerEarning(db: DB, p: {
  userId: string
  fallbackResellerId: string | null
  planId: string
  cycle: BillingCycle
  amountCents: number
  currency: string
  paymentRef: string
}) {
  try {
    const { data: u } = await db.from('users').select('referred_by').eq('id', p.userId).maybeSingle()
    const resellerId = u?.referred_by || p.fallbackResellerId
    if (!resellerId || resellerId === p.userId) return

    const { data: rp } = await db.from('reseller_profiles')
      .select('is_approved').eq('user_id', resellerId).maybeSingle()
    if (!rp?.is_approved) return

    await recordResellerEarning(db, { ...p, resellerId })
  } catch (e) {
    console.error('[stripe] reseller earning error:', (e as Error).message)
  }
}

/**
 * Records one reseller earning for a PLATFORM-billed paid invoice (only
 * money the platform actually collected): inserts reseller_earnings (unique
 * per reseller + payment_ref, so a replay is a no-op) and only then credits
 * the balance atomically via reseller_add_earning (028).
 * Earning = amount paid − the platform price of the base plan for the cycle,
 * both in USD; an invoice in any other currency earns nothing (no FX).
 * Never called for Connect or own-keys subscriptions (the money is on the
 * reseller's account, not the platform's).
 */
async function recordResellerEarning(db: DB, p: {
  resellerId: string
  userId: string
  planId: string
  cycle: BillingCycle
  amountCents: number
  currency: string
  paymentRef: string
}): Promise<void> {
  const resellerId = p.resellerId
  try {
    if (String(p.currency || '').toUpperCase() !== RESELLER_CURRENCY) {
      console.warn(`[stripe] invoice ${p.paymentRef} is in ${String(p.currency || '?').toUpperCase()}, not USD — no reseller earning recorded`)
      return
    }
    const { data: plan } = await db.from('plans').select('price_monthly, price_yearly').eq('id', p.planId).maybeSingle()
    const platformFee = basePlanPrice(plan, p.cycle)
    const grossAmount = fromMinorUnits(p.amountCents, p.currency)
    const resellerEarning = round2(Math.max(0, grossAmount - platformFee))
    if (resellerEarning <= 0) return

    // Application-level dedupe (the unique index from 028 may not exist yet).
    if (p.paymentRef) {
      const { data: already } = await db.from('reseller_earnings').select('id')
        .eq('reseller_id', resellerId).eq('payment_ref', p.paymentRef).limit(1)
      if (already?.length) return
    }

    const { error: insErr } = await db.from('reseller_earnings').insert({
      reseller_id: resellerId,
      referred_user_id: p.userId,
      amount: resellerEarning,
      gross_amount: grossAmount,
      platform_fee: platformFee,
      source: 'subscription',
      payment_ref: p.paymentRef,
    })
    if (insErr) {
      if (insErr.code !== '23505') console.error('[stripe] reseller_earnings insert failed:', insErr.message)
      return
    }

    const { error: rpcErr } = await db.rpc('reseller_add_earning', {
      p_user: resellerId, p_amount: resellerEarning, p_referred: p.userId,
    })
    if (rpcErr) {
      if (isMissingDbObject(rpcErr)) warnMissingOnce('reseller_add_earning()', rpcErr)
      else console.error('[stripe] reseller_add_earning failed:', rpcErr.message)
      // Pre-028 fallback (non-atomic) so balances still move.
      const { data: bal } = await db.from('reseller_profiles')
        .select('balance_pending, balance_total').eq('user_id', resellerId).maybeSingle()
      if (bal) {
        const { error } = await db.from('reseller_profiles').update({
          balance_pending: round2(Number(bal.balance_pending || 0) + resellerEarning),
          balance_total: round2(Number(bal.balance_total || 0) + resellerEarning),
        }).eq('user_id', resellerId)
        if (error) console.error('[stripe] reseller balance fallback failed:', error.message)
      }
    }
  } catch (e) {
    console.error('[stripe] reseller earning error:', (e as Error).message)
  }
}
