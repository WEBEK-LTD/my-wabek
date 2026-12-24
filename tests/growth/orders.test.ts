// Orders, payments, store orders and accepted quotes on an in-memory database:
//   node scripts/run-ts-tests.mjs tests/growth
import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'

const USER = '11111111-1111-4111-8111-111111111111'
const PHONE = '201000000000'
const EMPTY = [
  'commerce_orders', 'commerce_order_items', 'commerce_order_events', 'commerce_payments', 'commerce_installments', 'commerce_products', 'commerce_delivery_zones', 'commerce_subscriptions', 'commerce_stock_alerts', 'commerce_price_lists',
  'contacts', 'notifications', 'team_members', 'quotes', 'growth_settings',
]
const tables: Record<string, Row[]> = {
  users: [{ id: USER, plan_id: 'pro', role: 'user' }], plans: [{ id: 'pro', name: 'Pro', allow_commerce: true, max_orders_month: 1 }],
  whatsapp_instances: [{ id: '22222222-2222-4222-8222-222222222222', user_id: USER, status: 'connected', instance_type: 'cloud_api', phone_number_id: '1', access_token: 't' }],
}
let db: FakeDb
let orders: typeof import('../../lib/commerce/orders')
let payments: typeof import('../../lib/commerce/payments')
let quotes: typeof import('../../lib/growth/quotes')
const sent: string[] = []
let sendError = ''
const purchases: { orderRef: string; amount: number; followUps?: string }[] = []
const settings = (s: Row = {}) => { tables.commerce_settings = [{ user_id: USER, base_currency: 'USD', default_language: 'en', prices_include_vat: true, vat_rate: 0, ...s }] }
const code = (c: string) => (e: unknown) => { assert.equal((e as { code?: string }).code, c); return true }
const newOrder = async (total: number, more: Record<string, unknown> = {}) =>
  (await orders.createOrder({ userId: USER, customerPhone: PHONE, source: 'manual', items: [{ name: 'Sofa', unit_price: total, quantity: 1 }], ...more })).order
const now = (id: string) => tables.commerce_orders.find(o => o.id === id)!

before(async () => {
  db = await startFakeDb(tables, { unique: { commerce_payments: ['user_id', 'provider', 'provider_ref'] } })
  process.env.NEXT_PUBLIC_SUPABASE_URL = db.url
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test'
  const wa = await import('../../lib/wa-smart-send')
  Object.defineProperty(wa, 'smartSend', { value: async (p: { text: string }) => { if (sendError) return { error: sendError }; sent.push(p.text); return { messageId: 'wamid' } } })
  const purchase = await import('../../lib/growth/purchase')
  Object.defineProperty(purchase, 'recordPurchase', { value: async (p: (typeof purchases)[number]) => { purchases.push(p) } })
  orders = await import('../../lib/commerce/orders')
  payments = await import('../../lib/commerce/payments')
  quotes = await import('../../lib/growth/quotes')
})
beforeEach(() => {
  for (const t of EMPTY) tables[t] = []
  settings()
  sent.length = purchases.length = 0
  sendError = ''
})
after(async () => { await db.close() })

/* ── Payments ─────────────────────────────────────────────── */

const plan = (order: { id: unknown }, amounts: number[]) => {
  const rows: Row[] = amounts.map((amount, i) => ({ id: randomUUID(), order_id: order.id, user_id: USER, seq: i + 1, amount, currency: 'USD', status: 'due', reminder_count: 0, due_date: `2026-0${i + 1}-01` }))
  tables.commerce_installments.push(...rows)
  return rows
}

test('an order paid in full has no open installment and asks for nothing more', async () => {
  settings({ manual_methods: { instapay: { enabled: true } } })
  const order = await newOrder(300)
  const [first, second, third] = plan(order, [100, 100, 100])
  await payments.recordReceivedPayment(USER, { orderId: order.id, method: 'cash', installmentId: String(first.id), key: 'a', actorId: USER })
  assert.deepEqual([first.status, second.status, now(order.id).amount_paid], ['paid', 'due', 100])

  // 40 outside the plan: the next installment asks for the rest of it only.
  await payments.recordReceivedPayment(USER, { orderId: order.id, method: 'bank', amount: 40, key: 'b', actorId: USER })
  const link = await payments.createPayment({ userId: USER, orderId: order.id, provider: 'manual', method: 'instapay', installmentId: String(second.id), send: false })
  assert.equal((link.payment as Row).amount, 60)

  await payments.recordReceivedPayment(USER, { orderId: order.id, method: 'cash', key: 'c', actorId: USER })
  assert.deepEqual([second.status, third.status, now(order.id).payment_status, now(order.id).amount_paid], ['paid', 'paid', 'paid', 300])
  for (const installmentId of [undefined, String(third.id)]) {
    await assert.rejects(payments.createPayment({ userId: USER, orderId: order.id, provider: 'manual', method: 'instapay', installmentId }), code('nothing_due'))
  }
})

test('the reminder job asks for what is open, and for nothing on a paid order', async () => {
  const { runCommerceCron } = await import('../../lib/commerce/cron')
  const paid = await newOrder(100)
  const [old] = plan(paid, [100])
  Object.assign(now(paid.id), { payment_status: 'paid', amount_paid: 100, status: 'paid' })
  const open = await newOrder(100)
  const [next] = plan(open, [100])
  Object.assign(now(open.id), { payment_status: 'partially_paid', amount_paid: 40 })
  assert.equal((await runCommerceCron(new Date('2026-01-05T09:00:00Z'))).installments, 1)
  assert.equal(sent.length, 1)
  assert.match(sent[0], /60\.00/)
  assert.deepEqual([old.status, next.status], ['paid', 'due'])
})

test('reminders wait for the day where the shop is, follow their switch, and old rows never block new ones', async () => {
  const { runCommerceCron } = await import('../../lib/commerce/cron')
  const order = await newOrder(100)
  const [open] = plan(order, [100])
  // Finished reminders of other customers, all older.
  tables.commerce_installments.push(...Array.from({ length: 1200 }, () => ({ id: randomUUID(), order_id: randomUUID(), user_id: USER, seq: 9, amount: 1, currency: 'USD', status: 'due', reminder_count: 7, due_date: '2025-01-01' })))
  tables.users[0].timezone = 'Asia/Riyadh'
  const run = async (at: string) => (await runCommerceCron(new Date(at))).installments
  try {
    assert.equal(await run('2026-01-02T00:10:00Z'), 0) // 03:10
    settings({ status_notifications: { installment_overdue: { enabled: false } } })
    assert.equal(await run('2026-01-02T06:10:00Z'), 0)
    assert.equal(open.reminder_count, 0)
    settings()
    assert.equal(await run('2026-01-02T06:10:00Z'), 1) // 09:10
    assert.equal(await run('2026-01-02T19:10:00Z'), 0) // 22:10
  } finally { delete tables.users[0].timezone }
})

test('a reminder that could not go out is tried again the next hour; one that never can is not', async () => {
  const { runCommerceCron } = await import('../../lib/commerce/cron')
  const order = await newOrder(100)
  const [open] = plan(order, [100])
  const run = async (at: string) => (await runCommerceCron(new Date(at))).installments
  sendError = 'Instance not connected'
  assert.equal(await run('2026-01-05T09:00:00Z'), 0)
  assert.deepEqual([open.reminder_count, open.last_reminder_at], [0, null])
  sendError = ''
  assert.equal(await run('2026-01-05T10:00:00Z'), 1)
  assert.deepEqual([sent.length, open.reminder_count], [1, 1])

  // An overdue notice is not repeated for days: the last hour of the day counts.
  const late = plan(await newOrder(50), [50])[0]
  sendError = 'Instance not connected'
  await run('2026-01-05T20:00:00Z')
  assert.equal(late.reminder_count, 1)
  // The bridge did not answer (it may have gone out), or outside the 24 hours: no second try.
  for (const e of ['WhatsApp Web server did not answer', 'outside_window']) {
    const inst = plan(await newOrder(50), [50])[0]
    sendError = e
    await run('2026-01-05T11:00:00Z')
    assert.equal(inst.reminder_count, 1, e)
  }

  const sub: Row = { id: randomUUID(), user_id: USER, customer_name: 'Mona', customer_phone: PHONE, language: 'en', items: [], interval_unit: 'week', interval_count: 1, next_run_on: '2026-01-06', remind_days_before: 2, last_reminded_for: '2025-12-30', status: 'active' }
  tables.commerce_subscriptions.push(sub)
  sendError = 'Instance not connected'
  await runCommerceCron(new Date('2026-01-05T09:00:00Z'))
  assert.equal(sub.last_reminded_for, '2025-12-30')
  sendError = ''
  assert.equal((await runCommerceCron(new Date('2026-01-05T10:00:00Z'))).subscriptions_reminded, 1)
  assert.equal(sub.last_reminded_for, '2026-01-06')
})

test('a review request waits while the number is offline, for two days', async () => {
  const { sendReviewRequest } = await import('../../lib/growth/reviews')
  const { loadSettings } = await import('../../lib/growth/settings')
  const config = await loadSettings(USER)
  const row = { id: randomUUID(), user_id: USER, token: 'ABCDEFGH12', phone: PHONE, name: 'Mona', contact_id: null, language: 'en', status: 'scheduled', sent_at: null as string | null, send_at: '2026-01-01T00:00:00Z' }
  tables.review_requests = [row]
  const stored = () => tables.review_requests[0]
  sendError = 'Instance not connected'
  assert.equal((await sendReviewRequest(row, config)).retry, true)
  assert.equal(stored().status, 'scheduled')
  assert.ok(Date.parse(String(stored().send_at)) > Date.now())
  const first = stored().sent_at
  assert.ok(first)
  await sendReviewRequest({ ...row, sent_at: first as string }, config)
  assert.equal(stored().sent_at, first)
  // Two days later it is given up.
  assert.equal((await sendReviewRequest({ ...row, sent_at: new Date(Date.now() - 49 * 3600_000).toISOString() }, config)).retry, false)
  assert.equal(stored().status, 'failed')
  // The customer opted out: no second try.
  Object.assign(stored(), { status: 'scheduled', sent_at: null })
  sendError = 'opted_out'
  assert.equal((await sendReviewRequest(row, config)).retry, false)
  Object.assign(stored(), { status: 'scheduled', sent_at: null })
  sendError = ''
  assert.equal((await sendReviewRequest(row, config)).ok, true)
  assert.equal(stored().status, 'sent')
})

test('a recurring order leaves out what is gone and the shop is told', async () => {
  const { runCommerceCron } = await import('../../lib/commerce/cron')
  const product = (name: string, more: Row = {}) => ({ id: randomUUID(), user_id: USER, name, price: 10, currency: 'USD', is_active: true, track_inventory: true, stock_qty: 5, vat_rate: null, ...more })
  const [water, cups] = [product('Water', { stock_qty: 0 }), product('Cups')]
  tables.commerce_products.push(water, cups)
  const sub = (items: Row[]) => {
    const row: Row = { id: randomUUID(), user_id: USER, customer_name: 'Mona', customer_phone: PHONE, language: 'en', items, interval_unit: 'week', interval_count: 1, next_run_on: '2026-01-05', remind_days_before: 1, auto_create_order: true, status: 'active', cycles_done: 3, last_reminded_for: null }
    tables.commerce_subscriptions.push(row)
    return row
  }
  const one = sub([{ product_id: water.id, quantity: 1 }])
  const two = sub([{ product_id: water.id, quantity: 1 }, { product_id: cups.id, quantity: 2 }])
  const out = await runCommerceCron(new Date('2026-01-05T09:00:00Z'))
  assert.deepEqual([out.subscriptions_ordered, tables.commerce_orders.length, tables.commerce_orders[0].total], [1, 1, 20])
  assert.deepEqual([one.cycles_done, one.next_run_on, two.cycles_done, two.next_run_on], [3, '2026-01-12', 4, '2026-01-12'])
  const told = tables.notifications.filter(n => String(n.code).startsWith('commerce_recurring'))
  assert.deepEqual(told.map(n => [n.code, (n.params as Row).products]).sort(), [['commerce_recurring_missing', 'Water'], ['commerce_recurring_partial', 'Water']])
})

test('a store catalog is written in one go, updated in place, and stops at the plan limit', async () => {
  const { upsertProducts } = await import('../../lib/commerce/catalog')
  const items = Array.from({ length: 250 }, (_, i) => ({ external_id: `p${i}`, name: `Product ${i}`, price: i + 1, currency: 'USD' }))
  assert.deepEqual(await upsertProducts(USER, 'woocommerce', items, { room: 240 }).then(r => [r.created, r.updated, r.skipped.length, r.skipped[0].error]), [240, 0, 10, 'plan_limit'])
  assert.deepEqual(await upsertProducts(USER, 'woocommerce', [{ ...items[0], price: 99 }, items[245]], { room: 0 }).then(r => [r.created, r.updated, r.skipped.length]), [0, 1, 1])
  assert.equal(tables.commerce_products.find(p => p.external_id === 'p0')!.price, 99)
})

test('a cancelled order closes its installments without calling them paid', async () => {
  const order = await newOrder(200)
  const rows = plan(order, [100, 100])
  await orders.updateOrderStatus(USER, order.id, { to: 'cancelled', notify: false })
  assert.deepEqual(rows.map(r => r.status), ['cancelled', 'cancelled'])
})

test('paid in full counts once, whatever the way it became paid', async () => {
  const told = () => tables.notifications.filter(n => n.code === 'commerce_order_paid').length
  // In two parts.
  const parts = await newOrder(100)
  await payments.recordReceivedPayment(USER, { orderId: parts.id, method: 'cash', amount: 30, key: 'p1', actorId: USER })
  assert.deepEqual([told(), purchases.length], [0, 0])
  await payments.recordReceivedPayment(USER, { orderId: parts.id, method: 'cash', key: 'p2', actorId: USER })
  assert.deepEqual([told(), purchases.length, now(parts.id).status], [1, 1, 'paid'])
  assert.ok(now(parts.id).paid_at)
  // By hand, then on its way.
  const hand = await newOrder(50)
  await orders.updateOrderStatus(USER, hand.id, { to: 'paid', actorId: USER })
  await orders.updateOrderStatus(USER, hand.id, { to: 'shipped', actorId: USER })
  assert.deepEqual([told(), purchases.length], [2, 2])
  // The delivery fee was all that was left.
  const fee = await newOrder(40, { address: { text: 'x' }, deliveryFee: 10 })
  await payments.recordReceivedPayment(USER, { orderId: fee.id, method: 'cash', amount: 40, key: 'p3', actorId: USER })
  await orders.setOrderAddress(USER, fee.id, { text: 'y' }, { actorId: USER, manualFee: 0 })
  assert.deepEqual([now(fee.id).payment_status, told(), purchases.length], ['paid', 3, 3])
  assert.ok(now(fee.id).paid_at)
})

test('open payment links end with the order, and late money is recorded and reported', async () => {
  settings({ manual_methods: { instapay: { enabled: true } } })
  const order = await newOrder(100)
  const ask = () => payments.createPayment({ userId: USER, orderId: order.id, provider: 'manual', method: 'instapay', send: false })
  const [a, b] = [await ask(), await ask()].map(x => tables.commerce_payments.find(p => p.id === (x.payment as Row).id)!)
  await payments.confirmManualPayment(USER, String(a.id), USER)
  assert.deepEqual([a.status, b.status, now(order.id).payment_status], ['paid', 'cancelled', 'paid'])
  assert.equal(tables.notifications.filter(n => n.code === 'commerce_payment_extra').length, 0)
  // The provider reports a second payment.
  await orders.recordPayment(USER, { orderId: order.id, amount: 100, provider: 'stripe', method: 'card', paymentId: String(b.id) })
  assert.equal(b.status, 'paid')
  assert.equal(tables.notifications.filter(n => n.code === 'commerce_payment_extra').length, 1)
  assert.equal(purchases.length, 1)

  const gone = await newOrder(70)
  const c = (await payments.createPayment({ userId: USER, orderId: gone.id, provider: 'manual', method: 'instapay', send: false })).payment as Row
  assert.equal(now(gone.id).payment_status, 'pending')
  await orders.updateOrderStatus(USER, gone.id, { to: 'cancelled', actorId: USER })
  assert.deepEqual([tables.commerce_payments.find(p => p.id === c.id)!.status, now(gone.id).payment_status], ['cancelled', 'unpaid'])
})

test('an expired payment link gives the order back to unpaid, unless another one is open', async () => {
  settings({ manual_methods: { instapay: { enabled: true } } })
  const { runCommerceCron } = await import('../../lib/commerce/cron')
  const ask = async (id: string) => (await payments.createPayment({ userId: USER, orderId: id, provider: 'manual', method: 'instapay', send: false })).payment as Row
  const one = await newOrder(10); const two = await newOrder(20)
  const past = '2020-01-01T00:00:00Z'
  for (const p of [await ask(one.id), await ask(two.id)]) tables.commerce_payments.find(x => x.id === p.id)!.expires_at = past
  await ask(two.id)
  await runCommerceCron(new Date('2026-01-05T09:00:00Z'))
  assert.deepEqual([now(one.id).payment_status, now(two.id).payment_status], ['unpaid', 'pending'])
})

test('a delivery fee without an exchange rate is asked for, never guessed', async () => {
  const zone: Row = { id: randomUUID(), user_id: USER, name: 'Giza', kind: 'city', cities: ['Giza'], fee: 60, currency: 'EGP', free_over: null, min_order: null, is_active: true, sort_order: 0 }
  tables.commerce_delivery_zones.push(zone)
  const address = { city: 'Giza' }
  const made = await orders.createOrder({ userId: USER, customerPhone: PHONE, source: 'manual', items: [{ name: 'Sofa', unit_price: 100, quantity: 1 }], address })
  assert.deepEqual([made.warnings, made.order.delivery_fee, made.order.total, made.order.delivery_zone_id], [['delivery_rate_missing'], 0, 100, zone.id])
  const moved = await orders.setOrderAddress(USER, made.order.id, address, { actorId: USER })
  assert.deepEqual([moved.rateMissing, moved.outside, moved.order.total], [true, false, 100])
  // A fee typed by hand keeps the zone.
  const typed = await orders.setOrderAddress(USER, made.order.id, address, { actorId: USER, manualFee: 5 })
  assert.deepEqual([typed.rateMissing, typed.zoneId, typed.order.total], [false, zone.id, 105])
  settings({ fx_rates: { EGP: 50 } })
  assert.equal((await orders.setOrderAddress(USER, made.order.id, address, { actorId: USER })).order.total, 101.2)
  assert.equal((await orders.setOrderAddress(USER, made.order.id, { city: 'Oslo' }, { actorId: USER, manualFee: 7 })).outside, true)
})

test('an order that left or was cancelled does not wait for a location', async () => {
  const order = await newOrder(10)
  for (const to of ['confirmed', 'shipped'] as const) {
    now(order.id).awaiting = 'address'
    await orders.updateOrderStatus(USER, order.id, { to, actorId: USER })
    assert.equal(now(order.id).awaiting, to === 'shipped' ? null : 'address')
  }
})

test('cash on delivery without a text of the shop still writes to the customer', async () => {
  settings({ manual_methods: { cash_on_delivery: { enabled: true, instructions: ' ' } } })
  const order = await newOrder(10)
  sent.length = 0
  const r = await payments.createPayment({ userId: USER, orderId: order.id, provider: 'manual', method: 'cash_on_delivery' })
  assert.equal(r.sent?.ok, true)
  assert.match(sent[0], /10\.00.*cash/)
})

test('the page after paying hears what became of the payment', async () => {
  settings({ manual_methods: { instapay: { enabled: true } } })
  const { payState } = await import('../../lib/commerce/pay-state')
  const order = await newOrder(10)
  const p = (await payments.createPayment({ userId: USER, orderId: order.id, provider: 'manual', method: 'instapay', send: false })).payment as Row
  assert.equal((await payState(String(p.id)))?.state, 'pending')
  await payments.confirmManualPayment(USER, String(p.id), USER)
  assert.equal((await payState(String(p.id)))?.state, 'paid')
  assert.equal(await payState(randomUUID()), null)
  assert.equal(await payState('1 or 1'), null)
})

test('money received is recorded with every method switched off, and once per form', async () => {
  const order = await newOrder(80)
  const pay = () => payments.recordReceivedPayment(USER, { orderId: order.id, method: 'cash', amount: 50, key: 'form-1', actorId: USER })
  const both = await Promise.all([pay(), pay()])
  assert.deepEqual(both.map(r => r.counted).sort(), [false, true])
  assert.equal((await pay()).counted, false)
  assert.deepEqual([now(order.id).amount_paid, now(order.id).payment_status, tables.commerce_payments.length], [50, 'partially_paid', 1])
  await assert.rejects(payments.createPayment({ userId: USER, orderId: order.id, provider: 'manual', method: 'instapay' }), code('method_disabled'))
})

test('payments that arrive together are all counted', async () => {
  const order = await newOrder(100)
  await Promise.all([10, 20, 30].map(amount => orders.recordPayment(USER, { orderId: order.id, amount, provider: 'shop', providerRef: `p${amount}` })))
  assert.equal(now(order.id).amount_paid, 60)
})

/* ── Large discounts ──────────────────────────────────────── */

const discounted = async () => {
  settings({ discount_approval_pct: 10, manual_methods: { instapay: { enabled: true } } })
  const order = await newOrder(100, { discountPct: 20, priceListsAllowed: true })
  assert.deepEqual([order.total, order.approval_status], [80, 'pending'])
  return order
}
const held = async (id: string, why: string) => {
  await assert.rejects(orders.sendOrderSummary(USER, id), code(why))
  await assert.rejects(orders.updateOrderStatus(USER, id, { to: 'confirmed' }), code(why))
  await assert.rejects(payments.createPayment({ userId: USER, orderId: id, provider: 'manual', method: 'instapay' }), code(why))
  await assert.rejects(payments.recordReceivedPayment(USER, { orderId: id, method: 'cash', key: 'x', actorId: USER }), code(why))
  assert.deepEqual([sent, tables.commerce_payments, now(id).status], [[], [], 'new'])
}

test('a refused discount leaves the price, and the order waits until someone goes on with it', async () => {
  const { id } = await discounted()
  await held(id, 'approval_pending')
  await orders.decideApproval(USER, id, false, USER)
  assert.deepEqual([now(id).total, now(id).discount_total, now(id).discount_pct, now(id).approval_status], [100, 0, 0, 'rejected'])
  assert.deepEqual(tables.commerce_order_events.find(e => e.type === 'approval')?.details, { discount_pct: 20, from_total: 80, total: 100 })
  await held(id, 'approval_rejected')
  await assert.rejects(orders.decideApproval(USER, id, true, USER), code('not_pending'))

  await orders.continueAtFullPrice(USER, id, USER)
  await orders.updateOrderStatus(USER, id, { to: 'confirmed' })
  assert.deepEqual([now(id).total, now(id).status, sent.length], [100, 'confirmed', 1])
  assert.match(sent[0], /100\.00/)
})

test('an approved discount keeps the total and frees the order', async () => {
  const { id } = await discounted()
  await orders.decideApproval(USER, id, true, USER)
  await orders.updateOrderStatus(USER, id, { to: 'confirmed' })
  assert.deepEqual([now(id).total, now(id).approval_status, now(id).status], [80, 'approved', 'confirmed'])
})

test('cancelling an order that waits writes nothing to the customer and leaves nothing to decide', async () => {
  const { id } = await discounted()
  await orders.updateOrderStatus(USER, id, { to: 'cancelled' })
  assert.deepEqual([now(id).status, now(id).approval_status, sent], ['cancelled', 'not_required', []])
})

test('an order is refused when its total is not the one on screen', async () => {
  await assert.rejects(newOrder(100, { expectedTotal: 90 }), code('total_changed'))
  assert.equal(tables.commerce_orders.length, 0)
  const preview = await orders.previewOrder({ userId: USER, source: 'manual', items: [{ name: 'Sofa', unit_price: 100, quantity: 2 }], discountPct: 7.5 })
  assert.equal((await newOrder(0, { items: [{ name: 'Sofa', unit_price: 100, quantity: 2 }], discountPct: 7.5, expectedTotal: preview.total })).total, 185)
})

/* ── Store orders ─────────────────────────────────────────── */

const store = (o: Record<string, unknown>, notify?: boolean) =>
  orders.upsertExternalOrder(USER, 'shop', { external_id: 'A1', customer_phone: PHONE, items: [{ name: 'Mug', unit_price: 50, quantity: 2 }], ...o }, { notify })

test('a store order that is already paid writes to nobody', async () => {
  const r = await store({ payment_status: 'paid', status: 'shipped' })
  assert.deepEqual([r.created, r.order.status, r.order.payment_status, r.order.amount_paid, r.warnings], [true, 'shipped', 'paid', 100, []])
  const again = await store({ payment_status: 'paid', status: 'delivered' })
  assert.deepEqual([again.created, again.order.status, tables.commerce_orders.length, tables.commerce_payments.length], [false, 'delivered', 1, 1])
  assert.deepEqual(sent, [])
  assert.deepEqual(purchases.map(p => [p.orderRef, p.followUps]), [['shop:A1', 'carts']])
})

test('a store that asks for messages gets one, for where the order is now', async () => {
  await store({ payment_status: 'paid', status: 'shipped' }, true)
  assert.equal(sent.length, 1)
  assert.match(sent[0], /on its way/)
  assert.deepEqual(purchases.map(p => p.followUps), ['all'])
})

test('cash on delivery: a store order goes straight to delivered, and never back', async () => {
  await store({ status: 'new' })
  const r = await store({ status: 'delivered' })
  assert.deepEqual([r.order.status, r.order.payment_status, r.warnings], ['delivered', 'unpaid', []])
  assert.ok(r.order.confirmed_at && r.order.shipped_at && r.order.delivered_at)
  const back = await store({ status: 'confirmed' })
  assert.deepEqual([back.order.status, back.warnings], ['delivered', ['status_not_moved']])
  assert.deepEqual((await store({ status: 'packed' })).warnings, ['unknown_status'])
})

test('a refund in the store is a refund here', async () => {
  const { order } = await store({ payment_status: 'paid' })
  const rows = plan(order, [50, 50])
  const r = await store({ payment_status: 'refunded', status: 'returned' })
  assert.deepEqual([r.order.status, r.order.payment_status, tables.commerce_payments[0].status], ['returned', 'refunded', 'refunded'])
  assert.deepEqual(rows.map(i => i.status), ['cancelled', 'cancelled'])
})

/* ── Accepted quotes ──────────────────────────────────────── */

const accept = async (body: Record<string, unknown>) => {
  const q = await quotes.createQuote(USER, { customer_phone: PHONE, customer_name: 'Customer', currency: 'SAR', accept_action: 'create_order', ...body })
  const now = new Date().toISOString(), sent = { status: 'sent' as const, sent_at: now, updated_at: now }
  Object.assign(tables.quotes.find(r => r.id === q.id)!, sent)
  await quotes.decideQuote({ ...q, ...sent }, { decision: 'accept' })
  return tables.quotes.find(r => r.id === q.id)!
}

test('the order of an accepted quote costs what the customer accepted, whatever the store settings say', async () => {
  for (const [body, total] of [
    [{ items: [{ name: 'Design', qty: 1, unit_price: 1000, tax_pct: 15 }] }, 1150],
    [{ items: [{ name: 'Hours', qty: 2.5, unit_price: 100 }] }, 250],
    [{ items: [{ name: 'Audit', qty: 0.05, unit_price: 1000, discount_pct: 10 }] }, 45],
    [{ items: [{ name: 'Set', qty: 3, unit_price: 33.33, discount_pct: 7, tax_pct: 15 }, { name: 'Visit', qty: 1, unit_price: 19.99 }], discount_type: 'percent', discount_value: 12.5 }, 111.07],
    [{ items: [{ name: 'Oil', qty: 3, unit_price: 0.125, tax_pct: 19 }], currency: 'TND', discount_type: 'fixed', discount_value: 0.05 }, 0.387],
  ] as [Record<string, unknown>, number][]) for (const s of [{}, { vat_rate: 14 }, { vat_rate: 14, prices_include_vat: false }]) {
    settings(s)
    const quote = await accept(body)
    const order = tables.commerce_orders.find(o => o.id === quote.order_id)
    assert.deepEqual([quote.total, order?.total, order?.vat_total, order?.discount_total, order?.currency], [total, total, quote.tax_total, quote.discount_total, quote.currency])
    const { orderOfQuote } = await import('../../lib/growth/adapters')
    assert.equal((await orderOfQuote(USER, String(quote.order_id), Number(quote.total)))?.differs, false)
  }
})

test('an accepted quote whose order cannot be made says so, and makes it once the reason is gone', async () => {
  const quote = await accept({ customer_phone: '', items: [{ name: 'Design', qty: 1, unit_price: 1000 }] })
  assert.deepEqual([quote.status, quote.order_id, quote.accept_error], ['accepted', undefined, 'invalid_phone'])
  assert.deepEqual(tables.notifications.map(n => [n.user_id, n.code, n.link]), [[USER, 'quote_accept_failed', `/dashboard/quotes/${quote.id}`]])

  quote.customer_phone = PHONE
  for (let i = 0; i < 2; i++) assert.equal((await quotes.runAcceptAction({ ...quote } as never)).error, null)
  assert.deepEqual([quote.accept_error, tables.commerce_orders.length, tables.commerce_orders[0].id], [null, 1, quote.order_id])
})

/* ── Routes ───────────────────────────────────────────────── */

const call = async (handler: (req: never, res: never) => unknown, method: string, body: Row) => {
  const res = { code: 0, body: {} as Row, status(c: number) { this.code = c; return this }, json(b: Row) { this.body = b; return this }, setHeader() {}, getHeader() {} }
  await handler({ method, body, query: {}, headers: {} } as never, res as never)
  return res
}

test('the monthly order limit stops new store orders, not news about the ones already here', async () => {
  const { getCommerceAccess } = await import('../../lib/commerce/access')
  Object.defineProperty(await import('../../lib/commerce/v1'), 'v1Commerce', { value: async () => ({ auth: { via: 'api_key', userId: USER }, userId: USER, actorId: USER, access: await getCommerceAccess(USER) }) })
  const { default: handler } = await import('../../pages/api/v1/commerce/orders/index')
  const send = (external_id: string, status: string) => call(handler, 'POST', { source: 'shop', external_id, status, customer_phone: PHONE, items: [{ name: 'Mug', unit_price: 50 }] })
  assert.equal((await send('A1', 'new')).code, 201)
  const blocked = await send('A2', 'new')
  assert.deepEqual([blocked.code, blocked.body.code], [403, 'plan_limit'])
  const moved = await send('A1', 'shipped')
  assert.deepEqual([moved.code, moved.body.created, (moved.body.order as Row).status], [200, false, 'shipped'])
})

test('another base currency converts the exchange rates, or clears them and says so', async () => {
  Object.defineProperty(await import('../../lib/commerce/access'), 'requireCommerce', { value: async () => ({ user: { userId: USER }, ownerId: USER, actorId: USER, access: { priceLists: false } }) })
  const { default: handler } = await import('../../pages/api/commerce/settings')
  settings({ fx_rates: { EGP: 48, SAR: 3.75 } })
  const sar = await call(handler, 'PUT', { base_currency: 'SAR' })
  assert.deepEqual([sar.code, sar.body.fx, (sar.body.settings as Row).fx_rates], [200, 'converted', { EGP: 12.8, USD: 0.2666666667 }])
  const kwd = await call(handler, 'PUT', { base_currency: 'KWD' })
  assert.deepEqual([kwd.code, kwd.body.fx, (kwd.body.settings as Row).fx_rates], [200, 'cleared', {}])
})
