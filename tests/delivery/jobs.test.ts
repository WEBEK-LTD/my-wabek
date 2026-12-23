// A courier's stop follows its order until it is delivered; what failed or was
// cancelled can be planned again; the office can finish without the code.
import '../governance/next-stub.mjs'
import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { NextApiHandler } from 'next'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'

const OWNER = randomUUID(), NUMBER = randomUUID(), COURIER = randomUUID(), ORDER = randomUUID(), COD = randomUUID(), JOB = randomUUID(), COD_JOB = randomUUID()
const user: Row = { id: OWNER, email: 'o@example.com', role: 'user', is_active: true, sub_account_of: null, token_version: 0, plan_id: 'pro', name: 'Shop', language: 'en', timezone: 'UTC' }
const tables: Record<string, Row[]> = { plans: [{ id: 'pro', name: 'Pro', allow_delivery: true, max_couriers: -1, allow_commerce: true, allow_cod_confirm: true, max_messages: -1 }] }
const order = () => tables.commerce_orders[0]
const job = (id = JOB) => tables.delivery_jobs.find(j => j.id === id)!
let db: FakeDb, token: string
let sent: { to: string; text: string }[] = []
const realFetch = globalThis.fetch
const api: Record<string, NextApiHandler> = {}

before(async () => {
  db = await startFakeDb(tables, { or: true })
  process.env.NEXT_PUBLIC_SUPABASE_URL = db.url
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test'
  process.env.JWT_SECRET = 'delivery-test-secret-0123456789abcdef'
  process.env.WA_WEB_SERVER_URL = 'http://wa.invalid'
  process.env.WA_WEB_SERVER_SECRET = 'wa-test'
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    if (String(url).startsWith(db.url)) return realFetch(url, init)
    const b = JSON.parse(String(init?.body))
    sent.push({ to: String(b.to), text: String(b.message ?? b.text ?? '') })
    return new Response(JSON.stringify({ success: true, messageId: randomUUID() }), { headers: { 'Content-Type': 'application/json' } })
  }) as typeof fetch
  token = await (await import('../../lib/auth')).signToken({ userId: OWNER, email: 'o@example.com', role: 'user', tv: 0 } as never)
  api.job = (await import('../../pages/api/delivery/jobs/[id]/index')).default
  api.board = (await import('../../pages/api/delivery/board')).default
  api.ready = (await import('../../pages/api/delivery/assignable')).default
  api.plan = (await import('../../pages/api/delivery/jobs/index')).default
  api.settings = (await import('../../pages/api/delivery/settings')).default
  api.cash = (await import('../../pages/api/delivery/reconcile')).default
})
after(async () => { globalThis.fetch = realFetch; await db.close() })

beforeEach(() => {
  sent = []
  const at = '2026-12-14T08:00:00Z'
  Object.assign(tables, {
    users: [{ ...user }], system_settings: [], user_subscriptions: [], notifications: [], contacts: [], messages: [], conversations: [], ai_settings: [], wa_message_templates: [],
    whatsapp_instances: [{ id: NUMBER, user_id: OWNER, instance_type: 'wa_web', type: 'wa_web', status: 'connected' }],
    commerce_settings: [], commerce_installments: [], commerce_order_items: [], commerce_order_events: [], commerce_payments: [], commerce_delivery_zones: [], crm_audit_log: [], crm_qw_settings: [],
    commerce_orders: [{ id: ORDER, user_id: OWNER, number: 1024, customer_name: 'Sara', customer_phone: '966500000001', status: 'confirmed', payment_status: 'unpaid', total: 100, amount_paid: 0, currency: 'SAR', language: 'en', address: { text: 'Old street 1', city: 'Riyadh' }, approval_status: 'not_required', created_at: at }],
    crm_orders: [{ id: COD, user_id: OWNER, source: 'api', order_number: 'C-7', customer_name: 'Omar', phone: '966500000002', status: 'confirmed', payment_status: 'unpaid', total: 60, currency: 'SAR', language: 'en', shipping_address: 'Palm road 3', created_at: at }],
    delivery_settings: [], delivery_job_events: [],
    delivery_couriers: [{ id: COURIER, user_id: OWNER, name: 'Ali', phone: '966500000009', language: 'en', is_active: true, member_user_id: null, zone_ids: [] }],
    delivery_jobs: [
      { id: JOB, user_id: OWNER, courier_id: COURIER, order_kind: 'commerce', commerce_order_id: ORDER, cod_order_id: null, order_ref: '1024', status: 'assigned', route_date: '2026-12-14', sequence: 1, customer_name: 'Sara', customer_phone: '966500000001', language: 'en', address_text: 'Old street 1', city: 'Riyadh', lat: null, lng: null, currency: 'SAR', cod_amount: 100, cash_collected: null, track_token: 'a'.repeat(32) },
      { id: COD_JOB, user_id: OWNER, courier_id: COURIER, order_kind: 'cod', commerce_order_id: null, cod_order_id: COD, order_ref: 'C-7', status: 'assigned', route_date: '2026-12-14', sequence: 2, customer_name: 'Omar', customer_phone: '966500000002', language: 'en', address_text: 'Palm road 3', city: null, lat: null, lng: null, currency: 'SAR', cod_amount: 60, cash_collected: null, track_token: 'b'.repeat(32) },
    ],
  })
})

/** What the functions of migration 571 answer for a row. */
const OPEN = ['unassigned', 'assigned', 'picked_up', 'on_the_way', 'delivered']
function readyColumns() {
  for (const [table, key] of [['commerce_orders', 'commerce_order_id'], ['crm_orders', 'cod_order_id']]) {
    for (const o of tables[table]) {
      const jobs = tables.delivery_jobs.filter(j => j[key] === o.id)
      o.open_delivery = jobs.some(j => OPEN.includes(String(j.status)))
      o.ready_for_delivery = !o.open_delivery && (['confirmed', 'paid'].includes(String(o.status)) || (o.status === 'shipped' && jobs.some(j => ['failed', 'cancelled'].includes(String(j.status)))))
    }
  }
}

async function call(name: string, method: string, query: Record<string, string> = {}, body: unknown = {}) {
  if (name === 'ready') readyColumns()
  let status = 200, data: any
  const res = { status(c: number) { status = c; return res }, json(d: unknown) { data = d; return res }, setHeader() { return res }, getHeader() { return undefined }, end() { return res } }
  await api[name]({ method, body, query, headers: { authorization: `Bearer ${token}` }, cookies: {}, socket: {} } as never, res as never)
  return { status, body: data }
}

test('a paid order: nothing is left to collect, and the courier hears it', async () => {
  const { recordPayment } = await import('../../lib/commerce/orders')
  await recordPayment(OWNER, { orderId: ORDER, amount: 100, provider: 'manual', method: 'transfer' } as never)
  assert.equal(order().payment_status, 'paid')
  assert.equal(job().cod_amount, 0)
  const told = sent.filter(s => s.to === '966500000009')
  assert.equal(told.length, 1)
  assert.match(told[0].text, /1024 \(Sara\) changed.*Old street 1, Riyadh.*0\.00/)
  assert.equal(job(COD_JOB).cod_amount, 60)
})

test('a cancelled order: its delivery stops', async () => {
  const { updateOrderStatus } = await import('../../lib/commerce/orders')
  await updateOrderStatus(OWNER, ORDER, { to: 'cancelled', notify: false } as never)
  assert.equal(job().status, 'cancelled')
  assert.ok(job().cancelled_at)
  assert.match(sent[0].text, /1024 \(Sara\) was cancelled/)
})

test('a new address reaches the stop; a delivered one stays as it was', async () => {
  const { setOrderAddress } = await import('../../lib/commerce/orders')
  await setOrderAddress(OWNER, ORDER, { text: 'New street 9', city: 'Riyadh', lat: 24.7, lng: 46.7 }, { manualFee: 25 })
  assert.deepEqual([job().address_text, job().lat, job().cod_amount], ['New street 9', 24.7, order().total])
  job().status = 'delivered'
  await setOrderAddress(OWNER, ORDER, { text: 'Third street', city: 'Riyadh' }, { manualFee: 25 })
  assert.equal(job().address_text, 'New street 9')
})

test('a COD order that is cancelled or paid takes its delivery along', async () => {
  const { applyStoreNews } = await import('../../lib/crm-qw/cod')
  const { createClient } = await import('@supabase/supabase-js')
  const client = createClient(db.url, 'service-role-test') as never
  await applyStoreNews(client, tables.crm_orders[0], { paid: true })
  assert.equal(job(COD_JOB).cod_amount, 0)
  await applyStoreNews(client, tables.crm_orders[0], { cancelled: true })
  assert.equal(job(COD_JOB).status, 'cancelled')
})

test('the route shows the orders as they are now, also when an update was missed', async () => {
  Object.assign(order(), { payment_status: 'paid', amount_paid: 100 })
  tables.crm_orders[0].status = 'cancelled'
  const { courierRoute, courierAction } = await import('../../lib/delivery/server')
  const { createClient } = await import('@supabase/supabase-js')
  const client = createClient(db.url, 'service-role-test') as never
  const r = await courierRoute(client, tables.delivery_couriers[0], '2026-12-14')
  assert.deepEqual(r.jobs.map(j => [j.id, j.cod_amount]), [[JOB, 0]])
  order().status = 'cancelled'
  await assert.rejects(courierAction(client, tables.delivery_couriers[0], JOB, { action: 'status', status: 'picked_up' }), { code: 'conflict' })
  assert.equal(job().status, 'cancelled')
})

test('failed on an earlier day: listed again, and planned for today', async () => {
  order().status = 'shipped'
  Object.assign(job(), { status: 'failed', failure_reason: 'not_home' })
  Object.assign(job(COD_JOB), { status: 'failed' })
  tables.crm_orders[0].status = 'cancelled'
  let b = (await call('board', 'GET', { date: '2026-12-15' })).body
  assert.deepEqual(b.jobs.map((j: Row) => j.id), [JOB])
  assert.deepEqual([b.stats.failed, b.stats.total], [0, 0])
  assert.deepEqual((await call('ready', 'GET')).body.orders.map((o: Row) => o.id), [ORDER])
  const r = await call('plan', 'POST', {}, { orders: [{ kind: 'commerce', id: ORDER }], courier_id: COURIER, route_date: '2026-12-15' })
  assert.equal(r.body.created.length, 1)
  b = (await call('board', 'GET', { date: '2026-12-15' })).body
  assert.deepEqual(b.jobs.map((j: Row) => [j.id, j.status]), [[r.body.created[0].id, 'assigned']])
  assert.equal((await call('ready', 'GET')).body.orders.length, 0)
})

test('a failed delivery given to a courier goes on today’s route', async () => {
  Object.assign(job(), { status: 'failed', failure_reason: 'not_home' })
  await call('job', 'PATCH', { id: JOB }, { courier_id: COURIER })
  assert.deepEqual([job().status, job().route_date], ['assigned', new Date().toISOString().slice(0, 10)])
})

test('orders shipped another way are only found by search', async () => {
  order().status = 'shipped'
  tables.delivery_jobs = []
  assert.deepEqual((await call('ready', 'GET')).body.orders.map((o: Row) => o.id), [COD])
  assert.ok((await call('ready', 'GET', { q: 'Sara' })).body.orders.some((o: Row) => o.id === ORDER))
})

test('without the customer’s code: only the office, and only with a reason', async () => {
  tables.delivery_settings = [{ user_id: OWNER, timezone: 'Asia/Riyadh', require_otp: true, sync_commerce_status: false, messages: {} }]
  Object.assign(job(), { status: 'on_the_way', cash_collected: 100 })
  assert.deepEqual((await call('job', 'PATCH', { id: JOB }, { status: 'delivered' })).body.missing, ['otp'])
  const { changeStatus } = await import('../../lib/delivery/server')
  const { createClient } = await import('@supabase/supabase-js')
  await assert.rejects(changeStatus(createClient(db.url, 'service-role-test') as never, job(), { to: 'delivered', withoutCode: 'x' }, { kind: 'courier', id: null, courierId: COURIER }), { code: 'proof_missing' })
  assert.equal((await call('job', 'PATCH', { id: JOB }, { status: 'delivered', without_code: 'Customer confirmed by phone' })).status, 200)
  assert.equal(job().status, 'delivered')
  assert.deepEqual(tables.delivery_job_events.find(e => e.to_status === 'delivered')?.details, { without_code: 'Customer confirmed by phone', planned_for: '2026-12-14' })
})

test('time zone: chosen here, else the account’s, else not chosen', async () => {
  const tz = async () => { const s = (await call('settings', 'GET')).body.settings; return [s.timezone, s.timezone_chosen] }
  assert.deepEqual(await tz(), ['UTC', false])
  tables.users[0].timezone = 'Africa/Cairo'
  assert.deepEqual(await tz(), ['Africa/Cairo', false])
  await call('settings', 'PUT', {}, { require_photo: true })
  assert.equal(tables.delivery_settings[0].timezone, null)
  await call('settings', 'PUT', {}, { timezone: 'UTC' })
  assert.deepEqual(await tz(), ['UTC', true])
})

const today = () => new Date().toISOString().slice(0, 10)
const client = async () => (await import('@supabase/supabase-js')).createClient(db.url, 'service-role-test') as never
const deliver = async (amount: number, id = JOB) => {
  Object.assign(job(id), { status: 'on_the_way' })
  const r = await call('job', 'PATCH', { id }, { status: 'delivered', cash_collected: amount })
  assert.equal(r.status, 200, JSON.stringify(r.body))
}
const paid = () => tables.commerce_payments.filter(p => p.status === 'paid').map(p => [p.provider_ref, p.amount])

test('a new try starts without the proof and cash of the failed one, which stay in the timeline', async () => {
  Object.assign(job(), { status: 'failed', failure_reason: 'refused', photo_path: 'crm/x.jpg', signature_svg: '<svg/>', otp_verified_at: '2026-12-14T09:00:00Z', otp_attempts: 4, cash_collected: 100 })
  await call('job', 'PATCH', { id: JOB }, { courier_id: COURIER })
  assert.deepEqual([job().photo_path, job().signature_svg, job().otp_verified_at, job().otp_attempts, job().cash_collected], [null, null, null, 0, null])
  const kept = tables.delivery_job_events.find(e => e.type === 'earlier_try')?.details as Row
  assert.deepEqual([kept.photo_path, kept.signature_svg, kept.amount], ['crm/x.jpg', '<svg/>', 100])
  // The rules ask for the proof again.
  tables.delivery_settings = [{ user_id: OWNER, timezone: 'UTC', require_photo: true, messages: {} }]
  job().status = 'on_the_way'
  assert.deepEqual((await call('job', 'PATCH', { id: JOB }, { status: 'delivered', cash_collected: 100 })).body.missing, ['photo'])
})

test('a stop of an earlier day counts on the day it is delivered', async () => {
  assert.notEqual(job().route_date, today())
  await deliver(100)
  assert.equal(job().route_date, today())
  assert.equal((tables.delivery_job_events.find(e => e.to_status === 'delivered')?.details as Row).planned_for, '2026-12-14')
  assert.equal((await call('board', 'GET', { date: today() })).body.stats.cash.collected, 100)
})

test('a stop reported as failed counts on the day of the report; carried stops are sorted with those of today', async () => {
  await call('job', 'PATCH', { id: COD_JOB }, { status: 'failed', reason: 'no_answer' })
  assert.deepEqual([job(COD_JOB).status, job(COD_JOB).route_date], ['failed', today()])
  const later = randomUUID()
  tables.delivery_jobs.push({ ...job(), id: later, commerce_order_id: null, route_date: today(), sequence: 1 })
  const { reorderRoute } = await import('../../lib/delivery/server')
  await reorderRoute(await client(), OWNER, COURIER, today(), [later, JOB])
  assert.deepEqual([job(later).sequence, job().sequence], [1, 2])
})

test('a corrected amount changes the payment of this delivery, never adds one', async () => {
  await deliver(10)
  assert.deepEqual([paid(), order().amount_paid, order().payment_status], [[[`delivery:${JOB}`, 10]], 10, 'partially_paid'])
  assert.equal((await call('job', 'PATCH', { id: JOB }, { cash_collected: 100 })).status, 200)
  assert.deepEqual([paid(), order().amount_paid, order().payment_status], [[[`delivery:${JOB}`, 100]], 100, 'paid'])
  assert.equal((await call('job', 'PATCH', { id: JOB }, { cash_collected: 40 })).status, 200)
  assert.deepEqual([paid(), order().amount_paid, order().payment_status], [[[`delivery:${JOB}`, 40]], 40, 'partially_paid'])
  assert.equal((await call('job', 'PATCH', { id: JOB }, { cash_collected: 0 })).status, 200)
  assert.deepEqual([paid(), order().amount_paid, order().payment_status], [[], 0, 'unpaid'])
  const details = tables.delivery_job_events.filter(e => e.type === 'cash').map(e => (e.details as Row).corrected_from)
  assert.deepEqual(details.slice(-3), [10, 100, 40])
})

test('a COD order follows the corrected amount', async () => {
  await deliver(6, COD_JOB)
  assert.equal(tables.crm_orders[0].payment_status, 'unpaid')
  await call('job', 'PATCH', { id: COD_JOB }, { cash_collected: 60 })
  assert.equal(tables.crm_orders[0].payment_status, 'paid')
  await call('job', 'PATCH', { id: COD_JOB }, { cash_collected: 6 })
  assert.equal(tables.crm_orders[0].payment_status, 'unpaid')
})

test('cash handed over: one currency at a time, corrected only with a reason', async () => {
  tables.delivery_settlements = []
  await deliver(100)
  job(COD_JOB).currency = 'USD'
  await deliver(60, COD_JOB)
  const row = (await call('cash', 'GET', { date: today() })).body.couriers[0]
  assert.deepEqual(row.cash.map((c: Row) => [c.currency, c.due, c.collected, c.to_settle]), [['SAR', 100, 100, 100], ['USD', 60, 60, 60]])
  const hand = (body: Row) => call('cash', 'POST', {}, { courier_id: COURIER, date: today(), ...body })
  assert.equal((await hand({ received: 160 })).body.code, 'currency_required')
  assert.ok((await hand({ received: 95, currency: 'SAR' })).status < 300)
  const s = tables.delivery_settlements[0]
  assert.deepEqual([tables.delivery_settlements.length, s.currency, s.expected, s.difference], [1, 'SAR', 100, -5])
  assert.deepEqual([job().settlement_id, job(COD_JOB).settlement_id ?? null], [s.id, null])
  assert.equal((await call('job', 'PATCH', { id: JOB }, { cash_collected: 95 })).body.code, 'cash_note_required')
  assert.equal((await call('job', 'PATCH', { id: JOB }, { cash_collected: 95, cash_note: 'Typed wrong' })).status, 200)
  assert.deepEqual([s.expected, s.difference, order().amount_paid], [95, 0, 95])
  const { setCash } = await import('../../lib/delivery/server')
  await assert.rejects(setCash(await client(), job(), 100, { kind: 'staff', id: OWNER }, { note: 'x' }), { code: 'settled' })
})

test('ready orders: oldest first with the total, and orders over the limit are named', async () => {
  tables.delivery_jobs = []
  tables.commerce_orders = Array.from({ length: 130 }, (_, i) => ({ ...order(), id: randomUUID(), number: 2000 + i, created_at: new Date(Date.UTC(2026, 10, 1) + i * 60_000).toISOString() }))
  const r = (await call('ready', 'GET', { limit: '100' })).body
  assert.deepEqual([r.total, r.orders.length, r.orders[0].ref], [131, 100, '2000'])
  const p = (await call('plan', 'POST', {}, { orders: tables.commerce_orders.slice(0, 103).map(o => ({ kind: 'commerce', id: o.id })), courier_id: COURIER, route_date: today() })).body
  assert.deepEqual([p.created.length, p.skipped.length, p.skipped[0].code], [100, 3, 'too_many'])
})
