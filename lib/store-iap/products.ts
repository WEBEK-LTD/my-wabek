// Store products for WABEK plans — ONE definition shared by the server and the
// mobile app. mobile/src/lib/store-products.ts is a byte-identical copy (the
// app is a separate TypeScript project); tests/billing-stores/products.test.ts
// fails when the two drift. Keep this file free of imports.
//
// Apple (App Store Connect): one auto-renewable subscription per plan + cycle,
//   `com.webek.wabek.<plan>.<monthly|yearly>`, all in one subscription group.
// Google Play (Play Console): one subscription PRODUCT per plan
//   (`wabek_<plan>`) with base plans `monthly` and `yearly` and a free-trial
//   offer `trial-3d` (new subscribers only). Play product ids can't contain the
//   plan/cycle dots used by Apple, and a cycle is a base plan, not a product.
//
// Prices: store prices are the website price + 30% (store fee), rounded to .99.
// Business yearly is not sold in either store: +30% of the website's yearly
// Business price (1,908 → 2,480) is above both stores' standard maximum
// subscription price (US$999.99 for Apple, US$999.99 for Google Play).
// Pro yearly is not sold on Google Play either: Google adds each country's tax and
// then applies that country's own maximum (€940 in the euro area, our price there
// would be €1,099.99 or more).

export const STORE_PLANS = ['starter', 'pro', 'business'] as const
export type StorePlan = (typeof STORE_PLANS)[number]
export type StoreCycle = 'monthly' | 'yearly'
export type StorePlatform = 'ios' | 'android'

export const APP_PACKAGE = 'com.webek.wabek'
export const STORE_TRIAL_DAYS = 3
export const GOOGLE_TRIAL_OFFER_ID = 'trial-3d'
export const STORE_MARKUP = 0.3

/** Plan + cycle pairs sold in the stores (Business is monthly only). */
export const STORE_OFFERS: readonly { plan: StorePlan; cycle: StoreCycle }[] = [
  { plan: 'starter', cycle: 'monthly' }, { plan: 'starter', cycle: 'yearly' },
  { plan: 'pro', cycle: 'monthly' }, { plan: 'pro', cycle: 'yearly' },
  { plan: 'business', cycle: 'monthly' },
]

/** What Google Play sells: the store offers without Pro yearly (see the top of this file). */
export const GOOGLE_OFFERS = STORE_OFFERS.filter(o => !(o.plan === 'pro' && o.cycle === 'yearly'))

/** Store price in USD for a website price: +30%, rounded up to the next .99. */
export function storePriceUsd(webPrice: number): number {
  if (!(webPrice > 0)) return 0
  return Math.ceil(webPrice * (1 + STORE_MARKUP)) - 0.01
}

/**
 * Website list prices (USD) the store prices are derived from — the same values
 * as the `plans` table (Starter 29 / 276, Pro 79 / 758, Business 199 / 1908).
 * Change them here AND in Admin → Plans when the website prices change, then
 * re-run the "Google Play billing — setup" workflow (scripts/play-billing-setup.mjs)
 * and update App Store Connect.
 */
export const WEB_LIST_PRICES_USD: Record<StorePlan, Record<StoreCycle, number>> = {
  starter: { monthly: 29, yearly: 276 },
  pro: { monthly: 79, yearly: 758 },
  business: { monthly: 199, yearly: 1908 },
}

/** The store price (USD) of every plan + cycle sold in the App Store, or in Google Play. */
export function storePrices(platform: StorePlatform = 'ios'): { plan: StorePlan; cycle: StoreCycle; usd: number }[] {
  return (platform === 'android' ? GOOGLE_OFFERS : STORE_OFFERS).map(o => ({ ...o, usd: storePriceUsd(WEB_LIST_PRICES_USD[o.plan][o.cycle]) }))
}

/** Product titles shown by the stores. */
export const STORE_PLAN_TITLES: Record<StorePlan, string> = { starter: 'WABEK Starter', pro: 'WABEK Pro', business: 'WABEK Business' }

// ── Apple ────────────────────────────────────────────────────────────────────
export function appleProductId(plan: StorePlan, cycle: StoreCycle, bundleId = APP_PACKAGE): string {
  return `${bundleId}.${plan}.${cycle}`
}
export function appleProductIds(bundleId = APP_PACKAGE): string[] {
  return STORE_OFFERS.map(o => appleProductId(o.plan, o.cycle, bundleId))
}
export function parseAppleProductId(productId: string, bundleId = APP_PACKAGE): { plan: StorePlan; cycle: StoreCycle } | null {
  const prefix = `${bundleId}.`
  if (typeof productId !== 'string' || !productId.startsWith(prefix)) return null
  const [plan, cycle, ...rest] = productId.slice(prefix.length).split('.')
  if (rest.length || !isPlan(plan) || !isCycle(cycle)) return null
  return { plan, cycle }
}

// ── Google Play ──────────────────────────────────────────────────────────────
export function googleProductId(plan: StorePlan): string {
  return `wabek_${plan}`
}
/** Play subscription products and their base plans. */
export function googleProducts(): { productId: string; plan: StorePlan; basePlans: StoreCycle[] }[] {
  return STORE_PLANS.map(plan => ({
    productId: googleProductId(plan),
    plan,
    basePlans: GOOGLE_OFFERS.filter(o => o.plan === plan).map(o => o.cycle),
  }))
}
export function googleProductIds(): string[] {
  return STORE_PLANS.map(googleProductId)
}
/**
 * `wabek_<plan>` + base plan id → plan + cycle. The base plan id is required to
 * know the cycle; unknown products or base plans return null.
 */
export function parseGoogleProduct(productId: string, basePlanId: string | null | undefined): { plan: StorePlan; cycle: StoreCycle } | null {
  const m = /^wabek_([a-z]+)$/.exec(typeof productId === 'string' ? productId : '')
  if (!m || !isPlan(m[1])) return null
  const plan = m[1]
  if (!isCycle(basePlanId)) return null
  return GOOGLE_OFFERS.some(o => o.plan === plan && o.cycle === basePlanId) ? { plan, cycle: basePlanId } : null
}

/** Google Play's subscription center, optionally for one product. */
export function googleManageUrl(productId?: string | null): string {
  const base = 'https://play.google.com/store/account/subscriptions'
  return productId ? `${base}?sku=${encodeURIComponent(productId)}&package=${APP_PACKAGE}` : base
}

/** Plan order for upgrade / downgrade decisions (higher = bigger plan). */
export function planRank(plan: StorePlan): number {
  return STORE_PLANS.indexOf(plan)
}

/**
 * How an Android plan change is applied (Play "replacement mode"):
 * bigger plan → now, charged the prorated difference; smaller plan → at the next
 * renewal; same plan, other cycle → now, the remaining time credited.
 */
export function googleReplacementMode(from: StorePlan, to: StorePlan): 'charge-prorated-price' | 'deferred' | 'with-time-proration' {
  if (planRank(to) > planRank(from)) return 'charge-prorated-price'
  if (planRank(to) < planRank(from)) return 'deferred'
  return 'with-time-proration'
}

function isPlan(v: unknown): v is StorePlan {
  return typeof v === 'string' && (STORE_PLANS as readonly string[]).includes(v)
}
function isCycle(v: unknown): v is StoreCycle {
  return v === 'monthly' || v === 'yearly'
}
