import { test } from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync, createVerify } from 'node:crypto'
import { decodeRtdn, googleAccountHash, googleSubscriptionId, isGoogleSubscriptionId, mapGoogleSubscription, tokenMatches } from '../../lib/store-iap/google-state'
import { serviceAccount, signAssertion } from '../../lib/store-iap/google-play-api'
import type { SubscriptionPurchaseV2 } from '../../lib/store-iap/google-play-api'

const NOW = Date.parse('2026-12-21T12:00:00Z')
const iso = (ms: number) => new Date(ms).toISOString()
const DAY = 86_400_000

function sub(state: SubscriptionPurchaseV2['subscriptionState'], o: Partial<SubscriptionPurchaseV2> & { expiry?: number; basePlanId?: string; offerId?: string; productId?: string; autoRenew?: boolean; phase?: Record<string, unknown> } = {}): SubscriptionPurchaseV2 {
  return {
    subscriptionState: state,
    startTime: iso(o.expiry ? o.expiry - 30 * DAY : NOW - DAY),
    acknowledgementState: 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
    lineItems: [{
      productId: o.productId || 'wabek_pro',
      expiryTime: iso(o.expiry ?? NOW + 29 * DAY),
      autoRenewingPlan: { autoRenewEnabled: o.autoRenew ?? true },
      offerDetails: { basePlanId: o.basePlanId || 'monthly', ...(o.offerId ? { offerId: o.offerId } : {}) },
      ...(o.phase ? { offerPhase: o.phase } : {}),
    }],
    ...o,
  }
}

test('subscriptionsv2 states map to WABEK statuses', () => {
  const cases: [SubscriptionPurchaseV2, string | null][] = [
    [sub('SUBSCRIPTION_STATE_ACTIVE'), 'active'],
    [sub('SUBSCRIPTION_STATE_ACTIVE', { phase: { freeTrial: {} } }), 'trialing'],
    [sub('SUBSCRIPTION_STATE_ACTIVE', { phase: { basePrice: {} }, offerId: 'trial-3d' }), 'active'],
    [sub('SUBSCRIPTION_STATE_IN_GRACE_PERIOD'), 'past_due'],
    [sub('SUBSCRIPTION_STATE_ON_HOLD', { expiry: NOW - DAY }), 'paused'],
    [sub('SUBSCRIPTION_STATE_PAUSED', { expiry: NOW - DAY }), 'paused'],
    [sub('SUBSCRIPTION_STATE_CANCELED', { autoRenew: false }), 'active'],
    [sub('SUBSCRIPTION_STATE_CANCELED', { expiry: NOW - DAY }), 'cancelled'],
    [sub('SUBSCRIPTION_STATE_EXPIRED', { expiry: NOW - DAY }), 'cancelled'],
    [sub('SUBSCRIPTION_STATE_PENDING'), null],
    [sub('SUBSCRIPTION_STATE_PENDING_PURCHASE_CANCELED'), null],
  ]
  for (const [s, want] of cases) assert.equal(mapGoogleSubscription(s, NOW).status, want, `${s.subscriptionState} ${JSON.stringify(s.lineItems?.[0].offerPhase || {})}`)
})

test('trial without offerPhase: the trial-3d offer within its first days', () => {
  const s = sub('SUBSCRIPTION_STATE_ACTIVE', { offerId: 'trial-3d', startTime: iso(NOW - DAY), lineItems: [{ productId: 'wabek_pro', expiryTime: iso(NOW + 2 * DAY), offerDetails: { basePlanId: 'monthly', offerId: 'trial-3d' }, autoRenewingPlan: { autoRenewEnabled: true } }] })
  assert.equal(mapGoogleSubscription(s, NOW).status, 'trialing')
})

test('mapped details: plan, cycle, auto-renew, pending, acknowledgement, test purchase', () => {
  const s = mapGoogleSubscription(sub('SUBSCRIPTION_STATE_CANCELED', { productId: 'wabek_starter', basePlanId: 'yearly', autoRenew: false, testPurchase: {}, acknowledgementState: 'ACKNOWLEDGEMENT_STATE_PENDING' }), NOW)
  assert.equal(s.plan, 'starter'); assert.equal(s.cycle, 'yearly'); assert.equal(s.autoRenew, false)
  assert.equal(s.acknowledged, false); assert.equal(s.test, true)
  assert.equal(mapGoogleSubscription(sub('SUBSCRIPTION_STATE_PENDING'), NOW).pending, true)
  assert.equal(mapGoogleSubscription(sub('SUBSCRIPTION_STATE_ACTIVE', { productId: 'wabek_business', basePlanId: 'yearly' }), NOW).plan, null, 'not a sold product')
})

test('account hash: 64 hex, one-way, case-insensitive on the id, differs per user', () => {
  const id = '1b4e28ba-2fa1-11d2-883f-0016d3cca427'
  const h = googleAccountHash(id)
  assert.match(h, /^[0-9a-f]{64}$/)
  assert.equal(googleAccountHash(id.toUpperCase()), h)
  assert.notEqual(googleAccountHash('1b4e28ba-2fa1-11d2-883f-0016d3cca428'), h)
  assert.ok(!h.includes(id.replace(/-/g, '')))
})

test('subscription id scheme: google:<40 hex of the root token hash>', () => {
  const id = googleSubscriptionId('root-token.AO-J1Oz')
  assert.match(id, /^google:[0-9a-f]{40}$/)
  assert.equal(googleSubscriptionId('root-token.AO-J1Oz'), id)
  assert.ok(isGoogleSubscriptionId(id)); assert.ok(!isGoogleSubscriptionId('apple:1')); assert.ok(!isGoogleSubscriptionId(null))
})

const push = (n: unknown, messageId = 'm-1') => ({ message: { data: Buffer.from(JSON.stringify(n)).toString('base64'), messageId }, subscription: 'projects/p/subscriptions/s' })

test('RTDN decoding: subscription, voided, test, other, malformed', () => {
  const s = decodeRtdn(push({ version: '1.0', packageName: 'com.webek.wabek', eventTimeMillis: '1766300000000', subscriptionNotification: { version: '1.0', notificationType: 2, purchaseToken: 'tok-1', subscriptionId: 'wabek_pro' } }))
  assert.equal(s.kind, 'subscription')
  if (s.kind === 'subscription') { assert.equal(s.typeName, 'SUBSCRIPTION_RENEWED'); assert.equal(s.purchaseToken, 'tok-1'); assert.equal(s.messageId, 'm-1') }
  const v = decodeRtdn(push({ packageName: 'com.webek.wabek', voidedPurchaseNotification: { purchaseToken: 'tok-2', orderId: 'GPA.1', productType: 1, refundType: 1 } }, 'm-2'))
  assert.equal(v.kind, 'voided')
  if (v.kind === 'voided') { assert.equal(v.refundType, 1); assert.equal(v.orderId, 'GPA.1') }
  assert.equal(decodeRtdn(push({ packageName: 'com.webek.wabek', testNotification: { version: '1.0' } })).kind, 'test')
  assert.equal(decodeRtdn(push({ packageName: 'com.webek.wabek', oneTimeProductNotification: {} })).kind, 'other')
  // snake_case message_id (Pub/Sub sends both)
  assert.equal(decodeRtdn({ message: { data: Buffer.from('{"testNotification":{}}').toString('base64'), message_id: 'x' } }).messageId, 'x')
  for (const bad of [null, {}, { message: {} }, { message: { data: 'not base64 json!!', messageId: '1' } }, push({ subscriptionNotification: { notificationType: 2 } }), { message: { data: Buffer.from('{}').toString('base64') } }]) {
    assert.throws(() => decodeRtdn(bad))
  }
})

test('push token check is exact', () => {
  assert.ok(tokenMatches('s3cret', 's3cret'))
  assert.ok(!tokenMatches('s3cret ', 's3cret'))
  assert.ok(!tokenMatches(['s3cret'], 's3cret'))
  assert.ok(!tokenMatches('', ''))
  assert.ok(!tokenMatches('x', undefined))
})

test('service account JWT assertion is RS256-signed with the androidpublisher scope', () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
  const sa = serviceAccount(JSON.stringify({ client_email: 'play@x.iam.gserviceaccount.com', private_key: pem.replace(/\n/g, '\\n') }))!
  assert.ok(sa)
  assert.ok(serviceAccount(Buffer.from(JSON.stringify({ client_email: 'a', private_key: pem })).toString('base64')), 'base64 accepted')
  assert.equal(serviceAccount('{oops'), null); assert.equal(serviceAccount(''), null); assert.equal(serviceAccount('{"client_email":"a"}'), null)
  const jwt = signAssertion(sa, 1_700_000_000)
  const [h, c, sig] = jwt.split('.')
  const claims = JSON.parse(Buffer.from(c, 'base64url').toString())
  assert.equal(JSON.parse(Buffer.from(h, 'base64url').toString()).alg, 'RS256')
  assert.equal(claims.scope, 'https://www.googleapis.com/auth/androidpublisher')
  assert.equal(claims.aud, 'https://oauth2.googleapis.com/token')
  assert.equal(claims.exp - claims.iat, 3600)
  const v = createVerify('RSA-SHA256'); v.update(`${h}.${c}`)
  assert.ok(v.verify(publicKey, Buffer.from(sig, 'base64url')))
})

test('a smaller plan chosen for the next renewal: the current plan stays and does not look cancelled', () => {
  const old = { productId: 'wabek_pro', expiryTime: iso(NOW + 20 * DAY), autoRenewingPlan: { autoRenewEnabled: false }, offerDetails: { basePlanId: 'monthly' } }
  const next = { productId: 'wabek_starter', autoRenewingPlan: { autoRenewEnabled: true }, offerDetails: { basePlanId: 'monthly' } }
  for (const lineItems of [[{ ...old, deferredItemReplacement: { productId: 'wabek_starter' } }, next], [next, old], [{ ...old, deferredItemReplacement: { productId: 'wabek_starter' } }]]) {
    const s = mapGoogleSubscription(sub('SUBSCRIPTION_STATE_ACTIVE', { lineItems }), NOW)
    assert.equal(s.plan, 'pro'); assert.equal(s.status, 'active'); assert.equal(s.autoRenew, true)
  }
  // Cancelled afterwards: it really ends.
  assert.equal(mapGoogleSubscription(sub('SUBSCRIPTION_STATE_CANCELED', { lineItems: [{ ...old, deferredItemReplacement: null }] }), NOW).autoRenew, false)
  // At the renewal the new plan takes over.
  const after = mapGoogleSubscription(sub('SUBSCRIPTION_STATE_ACTIVE', { lineItems: [{ ...old, expiryTime: iso(NOW - DAY) }, { ...next, expiryTime: iso(NOW + 29 * DAY) }] }), NOW)
  assert.equal(after.plan, 'starter'); assert.equal(after.autoRenew, true)
})
