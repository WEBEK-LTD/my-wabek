// Cart reminders: one order closes every cart of the customer and counts once;
// a number that is offline puts a reminder off instead of ending the cart.
// Run: node scripts/run-ts-tests.mjs tests/growth/cart-reminders.test.ts
import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'

const U = randomUUID(), PHONE = '966500000001'
const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString()
const cart = (id: string, more: Row = {}): Row => ({
  id, user_id: U, source: 'api', external_id: id, phone: PHONE, name: 'Sara', status: 'open', currency: 'SAR', total: 50, items: [], cart_url: 'https://shop.example/c', language: 'en',
  reminders_sent: 0, reminder_step: null, reminder_tries: 0, abandoned_at: ago(2), next_reminder_at: ago(0.5), last_reminder_at: null, locked_until: null, last_error: null, ...more,
})
const tables: Record<string, Row[]> = {
  abandoned_carts: [], contacts: [], messages: [], system_settings: [], user_subscriptions: [], message_send_failures: [], rate_limits: [],
  plans: [{ id: 'pro', name: 'Pro', allow_cart_recovery: true, max_cart_reminders: 3, max_messages: -1 }],
  users: [{ id: U, email: 'o@example.com', role: 'user', is_active: true, sub_account_of: null, plan_id: 'pro' }],
  whatsapp_instances: [{ id: 'wa1', user_id: U, instance_type: 'wa_web', status: 'connected', is_default: true, created_at: ago(99) }],
  growth_settings: [{ user_id: U, settings: { cart: { enabled: true, expire_days: 7, steps: [{ delay_minutes: 60 }, { delay_minutes: 1440 }] } } }],
}
const rpc = {
  cart_reminders_expire: () => 0,
  cart_reminders_due: () => tables.abandoned_carts.filter(c => c.status === 'open' && c.next_reminder_at && String(c.next_reminder_at) <= new Date().toISOString()).map(c => ({ ...c })),
}
let db: FakeDb, answer: () => { status: number; body: Row }, sent = 0
let carts: typeof import('../../lib/growth/carts')
const realFetch = globalThis.fetch
before(async () => {
  db = await startFakeDb(tables, { rpc, or: true, unique: { abandoned_carts: ['user_id', 'source', 'external_id'] } })
  Object.assign(process.env, { NEXT_PUBLIC_SUPABASE_URL: db.url, SUPABASE_SERVICE_ROLE_KEY: 'k', JWT_SECRET: 'x'.repeat(40), WA_WEB_SERVER_URL: 'http://wa.invalid', WA_WEB_SERVER_SECRET: 's' })
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    if (String(url).startsWith(db.url)) return realFetch(url, init)
    sent++
    const a = answer()
    return new Response(JSON.stringify(a.body), { status: a.status, headers: { 'Content-Type': 'application/json' } })
  }) as typeof fetch
  carts = await import('../../lib/growth/carts')
})
after(() => { globalThis.fetch = realFetch; return db.close() })
beforeEach(() => { sent = 0; answer = () => ({ status: 200, body: { success: true, messageId: randomUUID() } }) })
const put = (...rows: Row[]) => { tables.abandoned_carts.splice(0, 1e9, ...rows) }
const row = (id: string) => tables.abandoned_carts.find(c => c.id === id)!
const minutesTo = (v: unknown) => Math.round((Date.parse(String(v)) - Date.now()) / 60_000)

test('an order counts once: for its own cart, else for the cart reminded last', async () => {
  put(cart('a', { reminders_sent: 1, last_reminder_at: ago(30) }), cart('b', { reminders_sent: 2, last_reminder_at: ago(3) }), cart('c'), cart('old', { reminders_sent: 1, abandoned_at: ago(24 * 9) }), cart('other', { phone: '966500000002' }))
  assert.equal(await carts.closeCartsForOrder({ userId: U, phone: PHONE, orderRef: 'api:1', amount: 200 }), 1)
  assert.deepEqual(['a', 'b', 'c', 'old', 'other'].map(i => [row(i).status, row(i).recovered_amount]), [['converted', 0], ['recovered', 200], ['converted', 0], ['open', undefined], ['open', undefined]])

  put(cart('a', { reminders_sent: 1, last_reminder_at: ago(30) }), cart('b', { reminders_sent: 2, last_reminder_at: ago(3) }))
  assert.equal(await carts.closeCartsForOrder({ userId: U, phone: PHONE, source: 'api', externalId: 'a', orderRef: 'api:2', amount: 80 }), 1)
  assert.deepEqual([row('a').status, row('a').recovered_amount, row('b').status, row('b').recovered_amount], ['recovered', 80, 'converted', 0])

  put(cart('a'), cart('b'))
  assert.equal(await carts.closeCartsForOrder({ userId: U, phone: PHONE, orderRef: 'api:3', amount: 80 }), 0)
  assert.deepEqual([row('a').status, row('b').status], ['converted', 'converted'])
})

test('sent: the next reminder is planned; after the last one the cart waits for its end', async () => {
  put(cart('a', { abandoned_at: ago(1.1) }))
  assert.equal((await carts.processDueCarts()).sent, 1)
  assert.deepEqual([row('a').reminders_sent, row('a').reminder_step, minutesTo(row('a').next_reminder_at), row('a').last_error], [1, 1, 1374, null])
  row('a').next_reminder_at = ago(0.1)
  await carts.processDueCarts()
  assert.deepEqual([row('a').status, row('a').reminders_sent, row('a').next_reminder_at], ['open', 2, null])
})

test('number offline: again after 20 minutes with the reason, six times, then the next reminder', async () => {
  put(cart('a'))
  answer = () => ({ status: 409, body: { error: 'Instance not connected' } })
  assert.deepEqual(await carts.processDueCarts(), { sent: 0, failed: 1, expired: 0 })
  assert.deepEqual([row('a').status, row('a').reminder_tries, minutesTo(row('a').next_reminder_at), !!row('a').last_error, row('a').locked_until], ['open', 1, 20, true, null])
  for (let i = 0; i < 5; i++) { row('a').next_reminder_at = ago(0.1); await carts.processDueCarts() }
  assert.deepEqual([row('a').status, row('a').reminder_step, row('a').reminder_tries, row('a').reminders_sent], ['open', 1, 0, 0])
  assert.ok(minutesTo(row('a').next_reminder_at) > 21 * 60)
  answer = () => ({ status: 200, body: { success: true, messageId: 'm' } })
  row('a').next_reminder_at = ago(0.1)
  await carts.processDueCarts()
  assert.deepEqual([row('a').reminders_sent, row('a').reminder_step, row('a').next_reminder_at, row('a').last_error], [1, 2, null, null])
})

test('a customer who unsubscribed or has no WhatsApp gets no more tries', async () => {
  put(cart('a'))
  tables.contacts.push({ id: 'c', user_id: U, phone: PHONE, name: 'Sara', opted_out: true, is_blocked: false, variables: null })
  await carts.processDueCarts()
  assert.deepEqual([row('a').status, sent, row('a').next_reminder_at], ['opted_out', 0, null])
  tables.contacts.length = 0
  put(cart('a'))
  answer = () => ({ status: 400, body: { error: 'Number is not on WhatsApp' } })
  await carts.processDueCarts()
  assert.deepEqual([row('a').status, row('a').next_reminder_at, !!row('a').last_error], ['failed', null, true])
})

test('a cart the shop sends again keeps a reminder that was put off', async () => {
  const later = new Date(Date.now() + 9 * 60_000).toISOString()
  put(cart('a', { next_reminder_at: later, reminder_tries: 2 }))
  const { loadSettings } = await import('../../lib/growth/settings')
  await carts.upsertCart(U, await loadSettings(U), { source: 'api', external_id: 'a', phone: PHONE, total: 70 }, 3)
  const now = tables.abandoned_carts.find(c => c.external_id === 'a')!
  assert.deepEqual([Date.parse(String(now.next_reminder_at)), Number(now.total)], [Date.parse(later), 70])
})
