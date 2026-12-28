import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  STORE_OFFERS, appleProductId, appleProductIds, googleManageUrl, googleProductIds, googleProducts, googleReplacementMode,
  parseAppleProductId, parseGoogleProduct, storePriceUsd,
} from '../../lib/store-iap/products'
import { IAP_PRODUCT_IDS, parseProductId } from '../../lib/apple-iap'

test('the mobile app copy of the product module is identical (one shared definition)', () => {
  const server = readFileSync(new URL('../../lib/store-iap/products.ts', import.meta.url), 'utf8')
  const app = readFileSync(new URL('../../mobile/src/lib/store-products.ts', import.meta.url), 'utf8')
  assert.equal(app, server, 'cp lib/store-iap/products.ts mobile/src/lib/store-products.ts')
})

test('Apple product ids are unchanged (no Business yearly)', () => {
  assert.deepEqual(IAP_PRODUCT_IDS, [
    'com.webek.wabek.starter.monthly', 'com.webek.wabek.starter.yearly',
    'com.webek.wabek.pro.monthly', 'com.webek.wabek.pro.yearly',
    'com.webek.wabek.business.monthly',
  ])
  assert.deepEqual(appleProductIds(), IAP_PRODUCT_IDS)
})

test('Apple product parsing', () => {
  assert.deepEqual(parseAppleProductId('com.webek.wabek.pro.yearly'), { plan: 'pro', cycle: 'yearly' })
  assert.deepEqual(parseProductId('com.webek.wabek.starter.monthly'), { plan: 'starter', cycle: 'monthly' })
  assert.deepEqual(parseAppleProductId(appleProductId('business', 'monthly')), { plan: 'business', cycle: 'monthly' })
  for (const bad of ['', 'com.webek.wabek.pro', 'com.webek.wabek.gold.monthly', 'com.webek.wabek.pro.weekly', 'com.other.app.pro.monthly', 'com.webek.wabek.pro.monthly.x', 'wabek_pro']) {
    assert.equal(parseAppleProductId(bad), null, bad)
  }
})

test('Google Play products: one subscription per plan with monthly / yearly base plans', () => {
  assert.deepEqual(googleProductIds(), ['wabek_starter', 'wabek_pro', 'wabek_business'])
  assert.deepEqual(googleProducts(), [
    { productId: 'wabek_starter', plan: 'starter', basePlans: ['monthly', 'yearly'] },
    { productId: 'wabek_pro', plan: 'pro', basePlans: ['monthly'] },
    { productId: 'wabek_business', plan: 'business', basePlans: ['monthly'] },
  ])
  // Play product ids: lowercase letters, digits, underscores, dots; must start with a letter/digit.
  for (const id of googleProductIds()) assert.match(id, /^[a-z0-9][a-z0-9_.]{0,39}$/)
})

test('Google product parsing needs a known base plan', () => {
  assert.deepEqual(parseGoogleProduct('wabek_starter', 'yearly'), { plan: 'starter', cycle: 'yearly' })
  assert.deepEqual(parseGoogleProduct('wabek_pro', 'monthly'), { plan: 'pro', cycle: 'monthly' })
  assert.equal(parseGoogleProduct('wabek_pro', 'yearly'), null)
  assert.deepEqual(parseGoogleProduct('wabek_starter', 'monthly'), { plan: 'starter', cycle: 'monthly' })
  assert.equal(parseGoogleProduct('wabek_business', 'yearly'), null, 'Business yearly is not sold in the stores')
  assert.equal(parseGoogleProduct('wabek_pro', null), null)
  assert.equal(parseGoogleProduct('wabek_pro', 'trial-3d'), null)
  assert.equal(parseGoogleProduct('wabek_gold', 'monthly'), null)
  assert.equal(parseGoogleProduct('com.webek.wabek.pro.monthly', 'monthly'), null)
})

test('store prices are the website price + 30%, ending in .99, under the stores\u2019 US$999.99 cap', () => {
  const web: Record<string, Record<string, number>> = { starter: { monthly: 29, yearly: 276 }, pro: { monthly: 79, yearly: 758 }, business: { monthly: 199, yearly: 1908 } }
  const expected: Record<string, number> = { 'starter.monthly': 37.99, 'starter.yearly': 358.99, 'pro.monthly': 102.99, 'pro.yearly': 985.99, 'business.monthly': 258.99 }
  for (const o of STORE_OFFERS) {
    const price = storePriceUsd(web[o.plan][o.cycle])
    assert.equal(Math.round(price * 100) / 100, expected[`${o.plan}.${o.cycle}`])
    assert.ok(price <= 999.99)
  }
  assert.ok(storePriceUsd(1908) > 999.99, 'Business yearly would be above the cap')
  assert.equal(storePriceUsd(0), 0)
})

test('replacement modes: upgrade now (prorated charge), downgrade at renewal, same plan prorated time', () => {
  assert.equal(googleReplacementMode('starter', 'pro'), 'charge-prorated-price')
  assert.equal(googleReplacementMode('business', 'starter'), 'deferred')
  assert.equal(googleReplacementMode('pro', 'pro'), 'with-time-proration')
})

test('manage-subscription deep link', () => {
  assert.equal(googleManageUrl('wabek_pro'), 'https://play.google.com/store/account/subscriptions?sku=wabek_pro&package=com.webek.wabek')
  assert.equal(googleManageUrl(null), 'https://play.google.com/store/account/subscriptions')
})
