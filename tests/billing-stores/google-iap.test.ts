import { test, before } from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { FakeDb, asDb, type Row } from './fake-db'
import { applyGooglePurchase } from '../../lib/store-iap/google-iap'
import { handleRtdn } from '../../lib/store-iap/rtdn'
import { googleAccountHash, googleSubscriptionId } from '../../lib/store-iap/google-state'
import { resetGooglePlayTokenCache, type SubscriptionPurchaseV2 } from '../../lib/store-iap/google-play-api'
import { __setPlatformKeyLoader } from '../../lib/platform-keys'

const U = '11111111-1111-4111-8111-111111111111'
const OTHER = '22222222-2222-4222-8222-222222222222'
const PRO = 'aaaaaaaa-0000-4000-8000-000000000002'
const BIZ = 'aaaaaaaa-0000-4000-8000-000000000003'
const DAY = 86_400_000

before(() => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON = JSON.stringify({ client_email: 'play@test.iam.gserviceaccount.com', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString() })
  resetGooglePlayTokenCache()
  // No dashboard value: the env var is the fallback.
  __setPlatformKeyLoader(async () => ({}))
})

function world(extra: Partial<Record<string, Row[]>> = {}) {
  const db = new FakeDb({
    users: [{ id: U, plan_id: null, plan_expires_at: null }, { id: OTHER, plan_id: null, plan_expires_at: null }],
    plans: [{ id: 'free-id', name: 'Free', is_active: true }, { id: 'st-id', name: 'Starter', is_active: true }, { id: PRO, name: 'Pro', is_active: true }, { id: BIZ, name: 'Business', is_active: true }],
    subscriptions: [],
    google_play_purchases: [],
    google_play_notifications: [],
    wix_user_links: [],
    system_settings: [],
    ...extra,
  })
  db.unique.google_play_notifications = 'message_id'
  return db
}

/** Fake Play API: purchases by token, plus a log of calls. */
function play(purchases: Record<string, SubscriptionPurchaseV2>) {
  const calls: string[] = []
  const fetchImpl = (async (url: string | URL, init?: RequestInit) => {
    const u = String(url)
    const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
    if (u.startsWith('https://oauth2.googleapis.com/token')) { calls.push('token'); return json(200, { access_token: 'at', expires_in: 3600 }) }
    const get = /subscriptionsv2\/tokens\/([^/?]+)$/.exec(u)
    if (get) { const tok = decodeURIComponent(get[1]); calls.push(`get ${tok}`); return purchases[tok] ? json(200, purchases[tok]) : json(404, {}) }
    const ack = /subscriptions\/([^/]+)\/tokens\/([^/:]+):acknowledge$/.exec(u)
    if (ack && init?.method === 'POST') {
      const tok = decodeURIComponent(ack[2]); calls.push(`ack ${tok}`)
      if (purchases[tok]) purchases[tok].acknowledgementState = 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED'
      return json(200, {})
    }
    return json(500, {})
  }) as typeof fetch
  return { calls, fetchImpl, purchases }
}

const p = (o: { product?: string; base?: string; state?: SubscriptionPurchaseV2['subscriptionState']; expiry?: number; user?: string | null; linked?: string; ack?: boolean; autoRenew?: boolean }): SubscriptionPurchaseV2 => ({
  subscriptionState: o.state || 'SUBSCRIPTION_STATE_ACTIVE',
  startTime: new Date(Date.now() - DAY).toISOString(),
  acknowledgementState: o.ack ? 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED' : 'ACKNOWLEDGEMENT_STATE_PENDING',
  linkedPurchaseToken: o.linked,
  externalAccountIdentifiers: o.user === null ? null : { obfuscatedExternalAccountId: googleAccountHash(o.user || U) },
  latestOrderId: 'GPA.0000-1',
  lineItems: [{ productId: o.product || 'wabek_pro', expiryTime: new Date(o.expiry ?? Date.now() + 30 * DAY).toISOString(), autoRenewingPlan: { autoRenewEnabled: o.autoRenew ?? true }, offerDetails: { basePlanId: o.base || 'monthly' } }],
})

const user = (db: FakeDb) => db.tables.users.find(r => r.id === U)!
const subRow = (db: FakeDb) => db.tables.subscriptions.find(r => r.user_id === U)

test('verify: a new Android purchase activates the plan, is acknowledged and stored as google:<root>', async () => {
  const db = world(); const g = play({ 'token.AO-A1': p({}) })
  const r = await applyGooglePurchase(asDb(db), { purchaseToken: 'token.AO-A1', verifyingUserId: U, fetchImpl: g.fetchImpl })
  assert.equal(r.outcome, 'applied')
  assert.equal(subRow(db)?.stripe_subscription_id, googleSubscriptionId('token.AO-A1'))
  assert.equal(subRow(db)?.status, 'active')
  assert.equal(subRow(db)?.billing_cycle, 'monthly')
  assert.equal(user(db).plan_id, PRO)
  assert.ok(user(db).plan_expires_at)
  assert.deepEqual(g.calls.filter(c => c.startsWith('ack')), ['ack token.AO-A1'])
  assert.equal(db.tables.google_play_purchases[0].acknowledged, true)
  assert.equal(db.tables.google_play_purchases[0].user_id, U)
  // Verifying again (restore) is idempotent: no second acknowledge, same row.
  await applyGooglePurchase(asDb(db), { purchaseToken: 'token.AO-A1', verifyingUserId: U, fetchImpl: g.fetchImpl })
  assert.equal(g.calls.filter(c => c.startsWith('ack')).length, 1)
  assert.equal(db.tables.subscriptions.length, 1)
})

test('verify: a purchase made from another WABEK account is refused', async () => {
  const db = world(); const g = play({ 'token.AO-B': p({ user: OTHER }) })
  await assert.rejects(applyGooglePurchase(asDb(db), { purchaseToken: 'token.AO-B', verifyingUserId: U, fetchImpl: g.fetchImpl }), (e: { status: number; code: string }) => e.status === 409 && e.code === 'iap_other_account')
  assert.equal(user(db).plan_id, null)
  // …and once claimed by its owner, nobody else can take it.
  await applyGooglePurchase(asDb(db), { purchaseToken: 'token.AO-B', verifyingUserId: OTHER, fetchImpl: g.fetchImpl })
  g.purchases['token.AO-B'].externalAccountIdentifiers = null
  await assert.rejects(applyGooglePurchase(asDb(db), { purchaseToken: 'token.AO-B', verifyingUserId: U, fetchImpl: g.fetchImpl }))
})

test('verify: no Play subscription on top of a live Apple / manual / Wix plan (not acknowledged → Play refunds it)', async () => {
  for (const [label, setup, code] of [
    ['apple', (db: FakeDb) => db.tables.subscriptions.push({ user_id: U, plan_id: PRO, stripe_subscription_id: 'apple:1000', status: 'active', current_period_end: new Date(Date.now() + DAY).toISOString() }), 'managed_by_apple'],
    ['manual', (db: FakeDb) => db.tables.subscriptions.push({ user_id: U, plan_id: PRO, stripe_subscription_id: null, status: 'active', current_period_end: new Date(Date.now() + DAY).toISOString() }), 'managed_by_manual'],
    ['wix', (db: FakeDb) => {
      user(db).plan_id = PRO
      db.tables.wix_user_links.push({ user_id: U, wix_instance_id: 'wix-1' })
      db.tables.system_settings.push({ key: `wix_plan_source_${U}`, value: { instanceId: 'wix-1', planId: PRO } })
    }, 'managed_by_wix'],
    ['stripe', (db: FakeDb) => db.tables.subscriptions.push({ user_id: U, plan_id: PRO, stripe_subscription_id: 'sub_123', status: 'active' }), 'managed_by_web'],
  ] as const) {
    const db = world(); setup(db); const g = play({ 'token.AO-C': p({}) })
    await assert.rejects(applyGooglePurchase(asDb(db), { purchaseToken: 'token.AO-C', verifyingUserId: U, fetchImpl: g.fetchImpl }), (e: { code: string }) => e.code === code, label)
    assert.equal(g.calls.filter(c => c.startsWith('ack')).length, 0, label)
  }
  // A linked Wix store whose plan was not bought on Wix does not block.
  const linked = world({ wix_user_links: [{ user_id: U, wix_instance_id: 'wix-1' }] })
  assert.equal((await applyGooglePurchase(asDb(linked), { purchaseToken: 'token.AO-W', verifyingUserId: U, fetchImpl: play({ 'token.AO-W': p({}) }).fetchImpl })).outcome, 'applied')
  // An ended manual period does not block.
  const db = world(); db.tables.subscriptions.push({ user_id: U, plan_id: PRO, stripe_subscription_id: null, status: 'active', current_period_end: new Date(Date.now() - DAY).toISOString() })
  const g = play({ 'token.AO-D': p({}) })
  assert.equal((await applyGooglePurchase(asDb(db), { purchaseToken: 'token.AO-D', verifyingUserId: U, fetchImpl: g.fetchImpl })).outcome, 'applied')
})

test('pending purchase: nothing granted until Play confirms it', async () => {
  const db = world(); const g = play({ 'token.AO-P': p({ state: 'SUBSCRIPTION_STATE_PENDING' }) })
  const r = await applyGooglePurchase(asDb(db), { purchaseToken: 'token.AO-P', verifyingUserId: U, fetchImpl: g.fetchImpl })
  assert.equal(r.outcome, 'pending')
  assert.equal(user(db).plan_id, null)
  assert.equal(g.calls.filter(c => c.startsWith('ack')).length, 0)
  // Payment completes → RTDN SUBSCRIPTION_PURCHASED → applied + acknowledged.
  g.purchases['token.AO-P'] = p({})
  const res = await handleRtdn(asDb(db), push(4, 'token.AO-P', 'msg-P'), { fetchImpl: g.fetchImpl, configured: true })
  assert.equal(res.status, 200); assert.equal(res.body.outcome, 'applied')
  assert.equal(user(db).plan_id, PRO)
  assert.ok(g.calls.includes('ack token.AO-P'))
})

const push = (type: number, token: string, messageId: string) => ({
  message: { messageId, data: Buffer.from(JSON.stringify({ packageName: 'com.webek.wabek', eventTimeMillis: String(Date.now()), subscriptionNotification: { notificationType: type, purchaseToken: token } })).toString('base64') },
})

test('RTDN: renewal, grace, hold, cancel, expiry, revoke — re-read from Play and applied; redelivery is a no-op', async () => {
  const db = world(); const g = play({ 'token.AO-R': p({}) })
  await applyGooglePurchase(asDb(db), { purchaseToken: 'token.AO-R', verifyingUserId: U, fetchImpl: g.fetchImpl })

  // Renewal: new expiry.
  const later = Date.now() + 60 * DAY
  g.purchases['token.AO-R'] = p({ expiry: later, ack: true })
  let r = await handleRtdn(asDb(db), push(2, 'token.AO-R', 'm1'), { fetchImpl: g.fetchImpl, configured: true })
  assert.equal(r.status, 200)
  assert.equal(Date.parse(user(db).plan_expires_at), Math.floor(later / 1000) * 1000)
  // Redelivered message: no Play call, no change.
  const gets = g.calls.filter(c => c.startsWith('get')).length
  r = await handleRtdn(asDb(db), push(2, 'token.AO-R', 'm1'), { fetchImpl: g.fetchImpl, configured: true })
  assert.deepEqual(r.body, { ok: true, duplicate: true })
  assert.equal(g.calls.filter(c => c.startsWith('get')).length, gets)
  assert.equal(db.tables.google_play_notifications.length, 1)

  // Grace period → past_due, plan kept.
  g.purchases['token.AO-R'] = p({ state: 'SUBSCRIPTION_STATE_IN_GRACE_PERIOD', ack: true })
  await handleRtdn(asDb(db), push(6, 'token.AO-R', 'm2'), { fetchImpl: g.fetchImpl, configured: true })
  assert.equal(subRow(db)?.status, 'past_due'); assert.equal(user(db).plan_id, PRO)

  // Account hold → paused, access ends now.
  g.purchases['token.AO-R'] = p({ state: 'SUBSCRIPTION_STATE_ON_HOLD', expiry: Date.now() - 1000, ack: true })
  await handleRtdn(asDb(db), push(5, 'token.AO-R', 'm3'), { fetchImpl: g.fetchImpl, configured: true })
  assert.equal(subRow(db)?.status, 'paused'); assert.ok(Date.parse(user(db).plan_expires_at) <= Date.now())

  // Recovered → active again.
  g.purchases['token.AO-R'] = p({ ack: true })
  await handleRtdn(asDb(db), push(1, 'token.AO-R', 'm4'), { fetchImpl: g.fetchImpl, configured: true })
  assert.equal(subRow(db)?.status, 'active'); assert.equal(user(db).plan_id, PRO)

  // Cancelled (auto-renew off): active until the end, cancel_at_period_end.
  g.purchases['token.AO-R'] = p({ state: 'SUBSCRIPTION_STATE_CANCELED', autoRenew: false, ack: true })
  await handleRtdn(asDb(db), push(3, 'token.AO-R', 'm5'), { fetchImpl: g.fetchImpl, configured: true })
  assert.equal(subRow(db)?.status, 'active'); assert.equal(subRow(db)?.cancel_at_period_end, true)

  // Revoked / expired → cancelled, plan removed.
  g.purchases['token.AO-R'] = p({ state: 'SUBSCRIPTION_STATE_EXPIRED', expiry: Date.now() - 1000, ack: true })
  await handleRtdn(asDb(db), push(12, 'token.AO-R', 'm6'), { fetchImpl: g.fetchImpl, configured: true })
  assert.equal(subRow(db)?.status, 'cancelled'); assert.equal(user(db).plan_id, null)
  assert.ok(db.tables.google_play_notifications.every(n => n.processed_at))
})

test('RTDN: voided purchase (refund) re-reads the purchase', async () => {
  const db = world(); const g = play({ 'token.AO-V': p({}) })
  await applyGooglePurchase(asDb(db), { purchaseToken: 'token.AO-V', verifyingUserId: U, fetchImpl: g.fetchImpl })
  g.purchases['token.AO-V'] = p({ state: 'SUBSCRIPTION_STATE_EXPIRED', expiry: Date.now() - 1000, ack: true })
  const body = { message: { messageId: 'v1', data: Buffer.from(JSON.stringify({ packageName: 'com.webek.wabek', voidedPurchaseNotification: { purchaseToken: 'token.AO-V', orderId: 'GPA.1', refundType: 1 } })).toString('base64') } }
  const r = await handleRtdn(asDb(db), body, { fetchImpl: g.fetchImpl, configured: true })
  assert.equal(r.status, 200); assert.equal(user(db).plan_id, null)
})

test('upgrade: the replacing token keeps the subscription id; the old token expiring does not end the new plan', async () => {
  const db = world(); const g = play({ 'token.AO-OLD': p({}) })
  await applyGooglePurchase(asDb(db), { purchaseToken: 'token.AO-OLD', verifyingUserId: U, fetchImpl: g.fetchImpl })
  const id = subRow(db)?.stripe_subscription_id
  g.purchases['token.AO-NEW'] = p({ product: 'wabek_business', linked: 'token.AO-OLD' })
  const r = await applyGooglePurchase(asDb(db), { purchaseToken: 'token.AO-NEW', verifyingUserId: U, fetchImpl: g.fetchImpl })
  assert.equal(r.outcome, 'applied')
  assert.equal(subRow(db)?.stripe_subscription_id, id, 'same google:<root> id across the chain')
  assert.equal(user(db).plan_id, BIZ)
  g.purchases['token.AO-OLD'] = p({ state: 'SUBSCRIPTION_STATE_EXPIRED', expiry: Date.now() - 1000, ack: true })
  const res = await handleRtdn(asDb(db), push(13, 'token.AO-OLD', 'up-1'), { fetchImpl: g.fetchImpl, configured: true })
  assert.equal(res.body.outcome, 'superseded')
  assert.equal(user(db).plan_id, BIZ); assert.equal(subRow(db)?.status, 'active')
})

test('RTDN: unknown token (not verified by the app yet) → 200 unlinked; other app → ignored; not configured → 503; malformed → 400', async () => {
  const db = world(); const g = play({ 'token.AO-X': p({}) })
  assert.equal((await handleRtdn(asDb(db), push(4, 'token.AO-X', 'u1'), { fetchImpl: g.fetchImpl, configured: true })).body.outcome, 'unlinked')
  assert.equal(user(db).plan_id, null)
  const other = { message: { messageId: 'o1', data: Buffer.from(JSON.stringify({ packageName: 'com.other', subscriptionNotification: { notificationType: 2, purchaseToken: 't' } })).toString('base64') } }
  assert.deepEqual((await handleRtdn(asDb(db), other, { configured: true })).body, { ignored: 'other app' })
  assert.equal((await handleRtdn(asDb(db), push(2, 'token.AO-X', 'nc1'), { configured: false })).status, 503)
  assert.equal((await handleRtdn(asDb(db), { nope: 1 }, { configured: true })).status, 400)
  const test = { message: { messageId: 't1', data: Buffer.from(JSON.stringify({ packageName: 'com.webek.wabek', testNotification: { version: '1.0' } })).toString('base64') } }
  assert.equal((await handleRtdn(asDb(db), test, { configured: true })).body.test, true)
  // Token Google doesn't know → ignored, not retried.
  assert.deepEqual((await handleRtdn(asDb(db), push(2, 'token.AO-missing', 'x1'), { fetchImpl: g.fetchImpl, configured: true })).body, { ignored: 'purchase_not_found' })
})
