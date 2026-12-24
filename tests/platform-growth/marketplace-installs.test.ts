// Paid marketplace apps: nobody pays twice, late money still installs the app, and an app
// that did not fetch its key is asked again. A suspended app loses its access meanwhile.
import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import { startFakeDb, type FakeDb } from '../governance/fake-postgrest'

const U = 'aaaaaaaa-0000-4000-8000-000000000001', APP = 'aaaaaaaa-0000-4000-8000-0000000000a1', I1 = 'aaaaaaaa-0000-4000-8000-0000000000d1'
type Row = Record<string, any>
let fake: FakeDb
let partnerUp = false
const events: Row[] = []
const sessions: Record<string, Row> = {}
let mk: typeof import('../../lib/platform-growth/marketplace/server')
let db: ReturnType<typeof import('../../lib/supabase').supabaseAdmin>

before(async () => {
  fake = await startFakeDb({
    users: [{ id: U, email: 'a@x.test', name: 'Shop', is_active: true, plan_id: 'biz' }],
    plans: [{ id: 'biz', name: 'Business', allow_marketplace: true, max_marketplace_installs: -1 }],
    subscriptions: [], api_keys: [], zapier_hooks: [], quick_replies: [], activity_logs: [], marketplace_reviews: [], marketplace_revenue: [], consent_records: [], audit_logs: [],
    marketplace_apps: [], marketplace_installs: [{ id: I1, app_id: APP, user_id: U, status: 'pending_payment', granted_scopes: ['send'], payment_ref: 'cs_1', api_key_id: null, token_exchanged_at: null, connect_tries: 0, connect_tried_at: null }],
  }, { unique: { marketplace_revenue: ['payment_ref'] } })
  process.env.NEXT_PUBLIC_SUPABASE_URL = fake.url
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'k'
  process.env.JWT_SECRET = 'x'.repeat(40)
  process.env.STRIPE_SECRET_KEY = 'sk_test_x'
  const { encryptSecret } = await import('../../lib/secret-box')
  fake.tables.marketplace_apps.push({
    id: APP, partner_id: 'p', slug: 'sync', kind: 'integration', name: 'Sync', manifest: {}, scopes: ['send'], pricing_model: 'one_time', price: 19, currency: 'USD',
    install_webhook_url: 'https://partner.example.com/h', webhook_secret: encryptSecret('s'.repeat(32), `mktapp:${APP}`), status: 'approved', revenue_share_pct: 20,
  })
  Object.defineProperty(await import('../../lib/security'), 'safeFetch', { value: async (_u: string, o: { body: string }) => { events.push(JSON.parse(o.body)); return { status: partnerUp ? 200 : 503 } } })
  Object.defineProperty(await import('../../lib/stripe'), 'getStripe', { value: () => ({ checkout: { sessions: {
    expire: async (id: string) => { if (sessions[id].status !== 'open') throw new Error('not open'); sessions[id].status = 'expired' },
    retrieve: async (id: string) => sessions[id],
  } } }) })
  sessions.cs_1 = { id: 'cs_1', status: 'open', payment_status: 'unpaid', amount_total: 1900, currency: 'usd', metadata: { install_id: I1, userId: U, app_id: APP } }
  mk = await import('../../lib/platform-growth/marketplace/server')
  db = (await import('../../lib/supabase')).supabaseAdmin()
})
after(() => fake.close())
const install = () => fake.tables.marketplace_installs.find(i => i.id === I1)! as Row

test('removing an unpaid app closes its payment page and does not count as installed', async () => {
  await mk.uninstallApp(db, { userId: U, actorId: U }, I1)
  assert.equal(sessions.cs_1.status, 'expired')
  assert.equal(install().status, 'uninstalled')
  assert.deepEqual((await mk.listAccountInstalls(db, U)).installed_app_ids, [])
  assert.equal(events.length, 0, 'the app never heard of the account')
})

test('money that still arrives installs the app, once', async () => {
  const paid = { ...sessions.cs_1, status: 'complete', payment_status: 'paid' } as never
  await mk.completePaidInstall(db, paid)
  assert.equal(install().status, 'active')
  assert.equal(install().webhook_status, 503)
  await mk.completePaidInstall(db, paid)
  assert.equal(events.length, 1)
  assert.equal(fake.tables.marketplace_revenue.length, 1)
})

test('an app that did not fetch its key is asked again, later and later', async () => {
  assert.equal(mk.nextConnectAt(0, null), 0)
  const t = '2026-01-01T00:00:00Z', h = (n: number) => (mk.nextConnectAt(n, t) - Date.parse(t) + 5 * 60_000) / 3600_000
  assert.deepEqual([1, 2, 3, 5, 9].map(h), [1, 2, 4, 16, 24])
  const oldKey = fake.tables.api_keys[0].key_hash
  partnerUp = true
  await mk.reconnectInstall(db, U, I1)
  assert.equal(fake.tables.api_keys.length, 1)
  assert.notEqual(fake.tables.api_keys[0].key_hash, oldKey, 'a fresh key: nobody received the first')
  assert.equal(events.at(-1)!.data.install_id, I1)
  assert.notEqual(events.at(-1)!.data.install_token, events[0].data.install_token)
  await assert.rejects(mk.exchangeInstallToken(db, events[0].data.install_token), { code: 'invalid_token' })
  const got = await mk.exchangeInstallToken(db, events.at(-1)!.data.install_token)
  assert.equal(got.install_id, I1)
  await assert.rejects(mk.reconnectInstall(db, U, I1), { code: 'already_connected' })
})

test('admin decisions only where they make sense; an emptied share is not 0 %', async () => {
  const { forgetSuspendedApps, hooksOfSuspendedApps } = await import('../../lib/platform-growth/marketplace/suspended')
  await assert.rejects(mk.adminDecide(db, 'adm', APP, 'reject', 'x'), { code: 'bad_status' })
  await assert.rejects(mk.adminSaveChecklist(db, APP, {}, ' '), { code: 'invalid_share' })
  fake.tables.zapier_hooks.push({ id: 'h1', user_id: U, api_key_id: install().api_key_id }, { id: 'h2', user_id: U, api_key_id: null })
  assert.equal((await hooksOfSuspendedApps(U)).size, 0)
  await mk.adminDecide(db, 'adm', APP, 'suspend', 'broken')
  assert.deepEqual(Array.from(await hooksOfSuspendedApps(U)), ['h1'])
  await assert.rejects(mk.adminDecide(db, 'adm', APP, 'suspend', 'again'), { code: 'bad_status' })
  fake.tables.marketplace_apps[0].status = 'approved'
  forgetSuspendedApps()
})

test('uninstalling takes the webhooks of the app along; bought once is bought', async () => {
  await mk.uninstallApp(db, { userId: U, actorId: U }, I1)
  assert.deepEqual(fake.tables.zapier_hooks.map(h => h.id), ['h2'])
  assert.equal(fake.tables.api_keys[0].is_active, false)
  const again = await mk.installApp(db, { userId: U, actorId: U }, APP, ['send'], 'https://x.test')
  assert.equal(again.status, 'active')
  assert.equal(again.checkout_url, undefined)
  assert.deepEqual((await mk.listAccountInstalls(db, U)).installed_app_ids, [APP])
})
