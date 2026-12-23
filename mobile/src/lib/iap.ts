// In-app subscriptions — the store's own billing only (App Store guideline
// 3.1.1, Google Play Payments policy): Apple In-App Purchase on iOS, Google Play
// Billing on Android. Plans are auto-renewable subscriptions with a 3-day free
// trial for new subscribers; every purchase is verified by WABEK's server
// (pages/api/mobile/iap/verify.ts), which also acknowledges Play purchases,
// before the transaction is finished.
//
// Products (one definition shared with the server: ./store-products.ts):
//   iOS     com.webek.wabek.<plan>.<monthly|yearly>
//   Android wabek_<plan> with base plans monthly / yearly and the offer trial-3d.
import { Linking, Platform } from 'react-native'
import { api } from './api'
import { APP_PACKAGE, GOOGLE_TRIAL_OFFER_ID, googleManageUrl, googleProductIds, googleReplacementMode, parseAppleProductId, parseGoogleProduct, type StoreCycle, type StorePlan } from './store-products'

type IapModule = typeof import('expo-iap')
type Purchase = import('expo-iap').Purchase

export type StoreOffer = {
  plan: StorePlan
  cycle: StoreCycle
  /** App Store product id / Play product id. */
  sku: string
  /** Android: the base plan (monthly / yearly). */
  basePlanId: string | null
  /** Android: the offer token to buy (trial offer when eligible, else the base plan). */
  offerToken: string | null
  displayPrice: string
  /** The free trial is offered to this customer (iOS: the product has one; Android: Play returned the trial offer). */
  freeTrial: boolean
  groupId: string | null
}

// Web preview only: tooling (store screenshots) can inject a fake store as globalThis.__WABEK_IAP_MOCK__
// and pick the platform it imitates with globalThis.__WABEK_IAP_PLATFORM__ ('ios' | 'android').
const g = globalThis as { __WABEK_IAP_MOCK__?: unknown; __WABEK_IAP_PLATFORM__?: string }
const webMock = Platform.OS === 'web' ? (g.__WABEK_IAP_MOCK__ as IapModule | undefined) : undefined
export const storePlatform: 'ios' | 'android' = Platform.OS === 'android' || (webMock && g.__WABEK_IAP_PLATFORM__ === 'android') ? 'android' : 'ios'
export const iapSupported = Platform.OS === 'ios' || Platform.OS === 'android' || !!webMock

let mod: IapModule | null = webMock || null
function iap(): IapModule {
  if (!iapSupported) throw new Error('In-app purchase is only available in the iPhone and Android apps')
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  if (!mod) mod = require('expo-iap') as IapModule
  return mod
}

let connected = false
export async function connect(): Promise<void> {
  if (connected) return
  await iap().initConnection()
  connected = true
}

/** The store's offers for WABEK plans. iOS: `appleSkus` from the server; Android: the shared Play product ids. */
export async function loadOffers(appleSkus: string[]): Promise<StoreOffer[]> {
  await connect()
  if (storePlatform === 'android') {
    const list = ((await iap().fetchProducts({ skus: googleProductIds(), type: 'subs' })) || []) as unknown as Record<string, unknown>[]
    const out: StoreOffer[] = []
    for (const p of list) {
      const sku = String(p.id)
      const offers = ((p.subscriptionOffers || []) as Record<string, unknown>[])
      for (const cycle of ['monthly', 'yearly'] as StoreCycle[]) {
        const parsed = parseGoogleProduct(sku, cycle)
        if (!parsed) continue
        const forPlan = offers.filter(o => o.basePlanIdAndroid === cycle)
        if (!forPlan.length) continue
        const trial = forPlan.find(o => o.id === GOOGLE_TRIAL_OFFER_ID)
        const base = forPlan.find(o => !o.id || o.id === cycle || o.id === sku) || forPlan.find(o => o !== trial) || trial!
        const chosen = trial || base
        out.push({
          plan: parsed.plan, cycle, sku, basePlanId: cycle,
          offerToken: (chosen.offerTokenAndroid as string) || null,
          displayPrice: recurringPrice(base) || String(base.displayPrice || p.displayPrice || ''),
          freeTrial: !!trial,
          groupId: null,
        })
      }
    }
    return out
  }
  const list = ((await iap().fetchProducts({ skus: appleSkus, type: 'subs' })) || []) as unknown as Record<string, unknown>[]
  return list.flatMap(p => {
    const parsed = parseAppleProductId(String(p.id))
    if (!parsed) return []
    const info = p.subscriptionInfoIOS as { subscriptionGroupId?: string } | undefined
    return [{
      plan: parsed.plan, cycle: parsed.cycle, sku: String(p.id), basePlanId: null, offerToken: null,
      displayPrice: String(p.displayPrice || ''),
      freeTrial: p.introductoryPricePaymentModeIOS === 'free-trial',
      groupId: info?.subscriptionGroupId || (p.subscriptionGroupIdIOS as string) || null,
    }]
  })
}

/** The price after any trial: the last (infinitely recurring) pricing phase. */
function recurringPrice(offer: Record<string, unknown> | undefined): string {
  const phases = ((offer?.pricingPhasesAndroid as { pricingPhaseList?: { formattedPrice: string; priceAmountMicros: string }[] } | undefined)?.pricingPhaseList) || []
  const paid = phases.filter(ph => Number(ph.priceAmountMicros) > 0)
  return paid.length ? paid[paid.length - 1].formattedPrice : ''
}

/** iOS: whether this Apple ID can still get the free trial in the group (Android: Play only returns eligible offers). */
export async function trialEligible(groupId: string | null): Promise<boolean> {
  if (storePlatform === 'android' || !groupId) return true
  try {
    return !!(await iap().isEligibleForIntroOfferIOS(groupId))
  } catch {
    return true
  }
}

export type VerifyResult = 'active' | 'pending'

/** Sends a purchase to WABEK, then finishes it with the store (unless the payment is still pending). */
async function verifyAndFinish(purchase: Purchase): Promise<VerifyResult> {
  const token = purchase.purchaseToken
  if (!token) throw new Error('Missing purchase data')
  if (storePlatform === 'android') {
    const p = purchase as Purchase & { currentPlanId?: string | null; purchaseState?: string }
    const r = await api<{ ok: boolean; pending?: boolean }>('/api/mobile/iap/verify', {
      method: 'POST',
      body: { platform: 'android', productId: p.productId, basePlanId: p.currentPlanId || undefined, purchaseToken: token, packageName: APP_PACKAGE },
    })
    if (r.pending || p.purchaseState === 'pending') return 'pending'
    // The server already acknowledged it; finishing tells Play Billing on the device too.
    try { await iap().finishTransaction({ purchase, isConsumable: false }) } catch { /* already acknowledged */ }
    return 'active'
  }
  await api('/api/mobile/iap/verify', { method: 'POST', body: { jws: token } })
  await iap().finishTransaction({ purchase, isConsumable: false })
  return 'active'
}

/**
 * Listens for purchase results (also those finished in the background: Ask to Buy,
 * an interrupted purchase, a pending Play payment completed later). Returns an unsubscribe function.
 */
export function listen(onVerified: (r: VerifyResult) => void, onError: (message: string | null) => void): () => void {
  const m = iap()
  const a = m.purchaseUpdatedListener(p => {
    verifyAndFinish(p).then(onVerified).catch(e => onError(e instanceof Error ? e.message : null))
  })
  const b = m.purchaseErrorListener(e => {
    if (String(e.code || '') === 'user-cancelled') return onError(null)
    onError(e.message || null)
  })
  return () => { a.remove(); b.remove() }
}

export interface BuyIds {
  /** iOS appAccountToken (the WABEK user id). */
  accountToken: string | null
  /** Android obfuscatedAccountId (one-way hash of the user id, from the server). */
  accountId: string | null
}

/**
 * Starts a purchase. On Android, a change between WABEK plans replaces the
 * current Play subscription (upgrade now, downgrade at renewal — see googleReplacementMode).
 */
export async function buy(offer: StoreOffer, ids: BuyIds, current?: { plan: StorePlan; sku: string } | null): Promise<void> {
  await connect()
  if (storePlatform === 'android') {
    if (!ids.accountId || !offer.offerToken) throw new Error('This plan is not available right now')
    let replace: { purchaseToken: string; oldProductId: string; mode: ReturnType<typeof googleReplacementMode> } | null = null
    if (current) {
      const old = (await activePlayPurchases()).find(p => p.productId === current.sku)
      if (old?.purchaseToken) replace = { purchaseToken: old.purchaseToken, oldProductId: current.sku, mode: googleReplacementMode(current.plan, offer.plan) }
    }
    await iap().requestPurchase({
      type: 'subs',
      request: {
        google: {
          skus: [offer.sku],
          obfuscatedAccountId: ids.accountId,
          subscriptionOffers: [{ sku: offer.sku, offerToken: offer.offerToken }],
          ...(replace ? {
            purchaseToken: replace.purchaseToken,
            subscriptionProductReplacementParams: { oldProductId: replace.oldProductId, replacementMode: replace.mode },
          } : {}),
        },
      },
    })
    return
  }
  if (!ids.accountToken) throw new Error('This plan is not available right now')
  await iap().requestPurchase({
    type: 'subs',
    request: { apple: { sku: offer.sku, appAccountToken: ids.accountToken, andDangerouslyFinishTransactionAutomatically: false } },
  })
}

async function activePlayPurchases(): Promise<Purchase[]> {
  const list = ((await iap().getAvailablePurchases()) || []) as Purchase[]
  const ours = googleProductIds()
  return list.filter(p => ours.includes(p.productId))
}

/** Restore: re-send this store account's WABEK subscriptions to WABEK. Returns how many were found. */
export async function restore(appleSkus: string[]): Promise<number> {
  await connect()
  const m = iap()
  if (storePlatform === 'android') {
    const mine = await activePlayPurchases()
    for (const p of mine) await verifyAndFinish(p)
    return mine.length
  }
  await m.restorePurchases()
  const list = ((await m.getAvailablePurchases()) || []) as Purchase[]
  const mine = list.filter(p => appleSkus.includes(p.productId))
  for (const p of mine) await verifyAndFinish(p)
  return mine.length
}

/** The store's own subscription management (cancel, change payment method). */
export async function manage(googleSku?: string | null): Promise<void> {
  if (storePlatform === 'android') {
    try {
      await connect()
      await iap().deepLinkToSubscriptions({ skuAndroid: googleSku || null, packageNameAndroid: APP_PACKAGE })
    } catch {
      await Linking.openURL(googleManageUrl(googleSku))
    }
    return
  }
  await connect()
  await iap().deepLinkToSubscriptions({})
}
