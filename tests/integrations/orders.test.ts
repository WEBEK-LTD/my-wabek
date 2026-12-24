// Store orders end to end: who gets a message and when, invoices that equal the
// order, parcels, COD decisions, forgotten carts.
import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'
import { orderInvoiceLines, orderTaxRate, totalDiffers, withoutTax } from '@/lib/integrations/invoice'
import type { NormalizedOrder, OrderStage } from '@/lib/integrations/types'

const USER = '11111111-1111-4111-8111-111111111111'
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const tables: Record<string, Row[]> = {}
const rpc: Record<string, (args: Row) => unknown> = {}
type Row_ = import('@/lib/integrations/server').ConnectionRow
let db: FakeDb
let engine: typeof import('@/lib/integrations/engine')
let cod: typeof import('@/lib/integrations/cod-hook')
let providers: typeof import('@/lib/integrations/providers')
let types: typeof import('@/lib/integrations/types')
let admin: import('@/lib/integrations/server').Db
/** What the customers got: [kind, params, text]. */
let sent: Array<{ kind: string; params: string[]; to: string }> = []
let sendError: string | null = null
let invoices: Array<import('@/lib/integrations/types').InvoiceRequest> = []
let pushed: string[] = []

const connection = (n: number, provider: string, category: string, settings: Row = {}): Row => ({
  id: uuid(n), user_id: USER, provider, category, status: 'connected', display_name: 'Shop', external_account_id: `a${n}`, credentials: {}, settings,
  webhook_token: `t${n}`, import_only: false, sync_cursor: {}, last_sync_at: null, last_error: null, last_error_at: null, created_at: '2026-01-01T00:00:00Z',
})
const store = () => tables.integration_connections[0] as unknown as Row_
const acct = () => tables.integration_connections[1] as unknown as Row_
const carrier = () => tables.integration_connections[2] as unknown as Row_
const events = (event: string) => tables.integration_events.filter(e => e.event === event)
const kinds = () => sent.map(s => s.kind)
const recent = () => new Date(Date.now() - 3600_000).toISOString()

const order = (stage: OrderStage, over: Partial<NormalizedOrder> = {}): NormalizedOrder => ({
  externalId: '1001', number: '#1001', stage, status: stage, total: { amount: 100, currency: 'SAR' }, customer: { externalId: 'c1', name: 'Mona Ali', phone: '966501234567' },
  items: [{ name: 'Bag', quantity: 1, unitPrice: 100 }], isCod: false, paid: false, createdAt: recent(), ...over,
} as NormalizedOrder)

before(async () => {
  db = await startFakeDb(tables, { or: true, rpc: rpc as never, unique: { integration_events: ['dedupe_key'], contacts: ['user_id', 'phone'] } })
  process.env.NEXT_PUBLIC_SUPABASE_URL = db.url
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'k'
  process.env.JWT_SECRET = 'test-secret-test-secret-test-secret'
  const smart = await import('@/lib/wa-smart-send')
  const send = async (p: { to: string; messageKind?: { kind: string; params: string[] } }) => {
    if (sendError) return { error: sendError }
    sent.push({ kind: p.messageKind?.kind || '?', params: p.messageKind?.params || [], to: p.to })
    return { messageId: 'm' }
  }
  Object.defineProperty(smart, 'smartSend', { value: send })
  Object.defineProperty(smart, 'smartSendWAWeb', { value: send })
  engine = await import('@/lib/integrations/engine')
  cod = await import('@/lib/integrations/cod-hook')
  providers = await import('@/lib/integrations/providers')
  types = await import('@/lib/integrations/types')
  admin = (await import('@/lib/supabase')).supabaseAdmin()
})
after(() => db.close())
beforeEach(() => {
  for (const k of Object.keys(tables)) delete tables[k]
  const plan = { id: 'p', max_contacts: '-1', max_integration_connections: '-1', allow_store_connectors: true, allow_shipping_connectors: true, allow_accounting_connectors: true, allow_crm_connectors: true, allow_einvoicing: true }
  Object.assign(tables, {
    users: [{ id: USER, plan_id: 'p', plans: plan, subscription_status: 'active', language: 'en' }], plans: [plan],
    integration_connections: [connection(1, 'shopify', 'store', { cod_handoff: false }), connection(2, 'xero', 'accounting', { auto_invoice_on: 'off' }), connection(3, 'smsa', 'shipping')],
    integration_records: [], integration_events: [], integration_shipments: [], contacts: [], notifications: [], zapier_hooks: [], webhook_deliveries: [], platform_settings: [], team_members: [],
    whatsapp_instances: [{ id: uuid(9), user_id: USER, status: 'connected', is_default: true, provider: 'cloud_api', connection_type: 'cloud_api', phone_number_id: '1', access_token: 't', created_at: '2026-01-01' }],
    cod_orders: [], crm_cod_orders: [],
  })
  sent = []; sendError = null; invoices = []; pushed = []
  providers.ACCOUNTING_CONNECTORS.xero!.createInvoice = async (_c, inv) => {
    invoices.push(inv)
    return { externalId: `INV${invoices.length}`, number: `N${invoices.length}`, status: 'unpaid', total: inv.lines.reduce((n, l) => n + l.quantity * l.unitPrice, 0) }
  }
  providers.STORE_CONNECTORS.shopify!.pushOrderStatus = async (_c, id, stage) => { pushed.push(`${id}:${stage}`) }
})

// ── Messages ────────────────────────────────────────────────────────────────

test('a new order and what happens to it: one message each, in the right words for a template', async () => {
  await engine.processOrder(admin, store(), order('pending'), { notify: true })
  await engine.processOrder(admin, store(), order('pending'), { notify: true })
  await engine.processOrder(admin, store(), order('shipped', { trackingNumber: 'T1', trackingUrl: 'https://t/T1', carrier: 'X' }), { notify: true })
  await engine.processOrder(admin, store(), order('delivered'), { notify: true })
  assert.deepEqual(kinds(), ['stores_order_received', 'stores_order_shipped', 'stores_order_delivered'])
  assert.deepEqual(sent[1].params, ['Mona', '#1001', 'https://t/T1', 'Shop'])
})

test('an old order met for the first time sends nothing and makes no invoice, whatever its stage', async () => {
  acct().settings.auto_invoice_on = 'confirmed'
  for (const [i, stage] of (['pending', 'shipped', 'delivered', 'cancelled'] as OrderStage[]).entries()) {
    await engine.processOrder(admin, store(), order(stage, { externalId: `o${i}`, paid: true, createdAt: '2025-01-01T00:00:00Z' }), { notify: true })
  }
  await engine.processOrder(admin, store(), order('delivered', { externalId: 'nodate', createdAt: undefined }), { notify: true })
  assert.deepEqual([kinds(), invoices.length, tables.integration_records.length], [[], 0, 5])
  // From now on it is known: a real change is told.
  await engine.processOrder(admin, store(), order('shipped', { externalId: 'o0', createdAt: '2025-01-01T00:00:00Z' }), { notify: true })
  assert.deepEqual(kinds(), ['stores_order_shipped'])
})

test('an import is silent, and a late older state does not undo a newer one', async () => {
  await engine.processOrder(admin, store(), order('delivered'), { notify: false })
  assert.deepEqual(kinds(), [])
  await engine.processOrder(admin, store(), order('shipped'), { notify: true })
  assert.deepEqual([kinds(), tables.integration_records[0].stage], [[], 'delivered'])
  await engine.processOrder(admin, store(), order('refunded'), { notify: true })
  assert.equal(tables.integration_records[0].stage, 'refunded')
  assert.equal(engine.nextStage('cancelled', 'pending'), 'cancelled')
  assert.equal(engine.nextStage('cancelled', 'processing'), 'processing')
  assert.equal(engine.nextStage('confirmed', 'unknown'), 'confirmed')
})

test('a message that failed is one line that says why, and is not counted as sent', async () => {
  sendError = 'outside_window'
  await engine.processOrder(admin, store(), order('pending'), { notify: true })
  assert.deepEqual(events('order_created').map(e => [e.status, e.detail, e.dedupe_key]), [['error', 'outside_window', null]])
})

// ── Invoices ────────────────────────────────────────────────────────────────

const words = { shipping: 'Shipping', other: 'Other', item: 'Order' }
const sum = (o: Partial<NormalizedOrder>) => Math.round(orderInvoiceLines(order('confirmed', o), words).reduce((n, l) => n + l.quantity * l.unitPrice, 0) * 100) / 100

test('the lines of an invoice add up to what the customer paid', () => {
  const items = [{ name: 'A', quantity: 3, unitPrice: 33.33 }, { name: 'B', quantity: 1, unitPrice: 50 }] as NormalizedOrder['items']
  assert.equal(sum({ items, total: { amount: 149.99, currency: 'SAR' } }), 149.99)
  assert.equal(sum({ items, total: { amount: 154.99, currency: 'SAR' }, shippingTotal: 20 }), 154.99)
  // Prices without VAT: 100 + 10 delivery, 15 % on both.
  const net = order('confirmed', { items: [{ name: 'A', quantity: 2, unitPrice: 50 }] as never, total: { amount: 126.5, currency: 'SAR' }, taxTotal: 16.5, shippingTotal: 10, taxIncluded: false })
  assert.deepEqual(orderInvoiceLines(net, words).map(l => [l.description, l.quantity, l.unitPrice]), [['A', 2, 57.5], ['Shipping', 1, 11.5]])
  assert.equal(orderTaxRate(net), 15)
  // A fee the store charged on top.
  assert.deepEqual(orderInvoiceLines(order('confirmed', { total: { amount: 115, currency: 'SAR' } }), words).map(l => [l.description, l.unitPrice]), [['Bag', 100], ['Other', 15]])
  assert.deepEqual(orderInvoiceLines(order('confirmed', { items: [] }), words), [{ description: 'Order #1001', quantity: 1, unitPrice: 100 }])
  assert.equal(orderTaxRate(order('confirmed')), undefined)
  assert.equal(Math.round(withoutTax(115, 15) * 1.15 * 100) / 100, 115)
  assert.deepEqual([totalDiffers(undefined, 5), totalDiffers(100.04, 100), totalDiffers(115, 100)], [false, false, true])
})

test('one invoice per order, also when two events arrive at once; another total is shown', async () => {
  acct().settings.auto_invoice_on = 'confirmed'
  await engine.processOrder(admin, store(), order('confirmed', { paid: true }), { notify: true })
  const rec = tables.integration_records.find(r => r.kind === 'order')!
  const make = () => engine.createInvoiceForOrder(admin, acct(), String(rec.id), order('confirmed'), { eInvoice: false })
  await Promise.all([make(), make(), make()])
  assert.equal(invoices.length, 1)
  assert.equal(events('invoice.create').length, 1)
  assert.deepEqual([events('invoice.create')[0].status, events('invoice.create')[0].detail], ['ok', 'N1 · #1001'])

  providers.ACCOUNTING_CONNECTORS.xero!.createInvoice = async () => ({ externalId: 'INVX', status: 'unpaid', total: 115 })
  await engine.processOrder(admin, store(), order('confirmed', { externalId: '1002', number: '#1002', paid: true }), { notify: true })
  const inv = tables.integration_records.find(r => r.external_id === 'INVX')!
  assert.equal((inv.data as Row).invoiceTotal, 115)
  assert.equal(events('invoice.total').length, 1)
})

test('refused keys do not lose the invoice: it is made when the program answers again', async () => {
  acct().settings.auto_invoice_on = 'confirmed'
  const good = providers.ACCOUNTING_CONNECTORS.xero!.createInvoice
  providers.ACCOUNTING_CONNECTORS.xero!.createInvoice = async () => { throw new types.ConnectorError('auth_failed', 'no', 401) }
  await engine.processOrder(admin, store(), order('confirmed', { paid: true }), { notify: true })
  const failed = events('invoice.create')[0]
  assert.equal(failed.status, 'error')
  assert.ok(failed.retry_at && failed.record_id)
  failed.created_at = recent()
  assert.equal(await engine.retryInvoices(admin), 0, 'not before its time')
  failed.retry_at = recent()
  providers.ACCOUNTING_CONNECTORS.xero!.createInvoice = good
  acct().status = 'error'
  assert.equal(await engine.retryInvoices(admin), 1)
  assert.deepEqual([invoices.length, events('invoice.create').length, events('invoice.create')[0].status, events('invoice.create')[0].retry_at], [1, 1, 'ok', null])
  assert.equal(await engine.retryInvoices(admin), 0)
  // An invoice the program does not accept is not sent again and again.
  providers.ACCOUNTING_CONNECTORS.xero!.createInvoice = async () => { throw new types.ConnectorError('provider_error', 'bad line', 400) }
  await engine.processOrder(admin, store(), order('confirmed', { externalId: '1003', paid: true }), { notify: true })
  assert.ok(!events('invoice.create').some(e => e.retry_at))
})

// ── Carrier and COD ─────────────────────────────────────────────────────────

test('delivered by the carrier: the order follows, the invoice is made, the customer hears it once', async () => {
  acct().settings.auto_invoice_on = 'delivered'
  await engine.processOrder(admin, store(), order('confirmed'), { notify: false })
  const rec = tables.integration_records[0]
  tables.integration_shipments.push({ id: uuid(50), user_id: USER, connection_id: uuid(3), tracking_number: 'T9', tracking_url: 'https://t/T9', order_record_id: rec.id, order_reference: '#1001', stage: 'in_transit', notify_whatsapp: true, recipient_phone: '966501234567', recipient_name: 'Mona Ali' })
  const t = { trackingNumber: 'T9', stage: 'delivered' as const, description: 'Delivered', events: [] }
  await engine.applyTracking(admin, carrier(), t)
  await engine.applyTracking(admin, carrier(), { ...t, stage: 'in_transit' })
  assert.deepEqual([kinds(), rec.stage, invoices.length, pushed], [['stores_shipment_update'], 'delivered', 1, ['1001:delivered']])
  assert.equal(tables.integration_shipments[0].stage, 'delivered')
})

test('a shipment without messages still moves the order', async () => {
  await engine.processOrder(admin, store(), order('confirmed'), { notify: false })
  tables.integration_shipments.push({ id: uuid(50), user_id: USER, connection_id: uuid(3), tracking_number: 'T9', order_record_id: tables.integration_records[0].id, stage: 'in_transit', notify_whatsapp: false, recipient_phone: '966501234567' })
  await engine.applyTracking(admin, carrier(), { trackingNumber: 'T9', stage: 'delivered', description: '', events: [] })
  assert.deepEqual([kinds(), tables.integration_records[0].stage], [[], 'delivered'])
})

test('the answer to the COD question goes to the connected store and makes the invoice', async () => {
  acct().settings.auto_invoice_on = 'confirmed'
  await engine.processOrder(admin, store(), order('pending', { isCod: true }), { notify: false })
  const rec = tables.integration_records[0]
  Object.assign(rec, { integration_connections: store(), 'integration_connections.provider': 'shopify', 'integration_connections.status': 'connected' }) // the join
  await cod.pushCodOrderToStore(admin, { user_id: USER, external_id: '1001', source: 'shopify', status: 'confirmed' }, null, '')
  assert.deepEqual([rec.stage, (rec.data as Row).codDecision, pushed, invoices.length], ['confirmed', 'confirm', ['1001:confirmed'], 1])
})

// ── Carts ───────────────────────────────────────────────────────────────────

test('a cart waits when the reminder cannot be sent now, and closes when the store is gone', async () => {
  const cart = (id: number, conn: number) => ({ id: uuid(id), connection_id: uuid(conn), user_id: USER, kind: 'cart', external_id: `k${id}`, stage: 'open', phone: '966501234567', created_at: recent(), synced_at: recent(), data: { customer: { name: 'Mona' }, checkoutUrl: 'https://s/c' } })
  tables.integration_records.push(cart(60, 1), cart(61, 77))
  rpc.integration_carts_due = () => tables.integration_records.filter(r => r.stage === 'open')
  tables.whatsapp_instances[0].status = 'disconnected'
  assert.equal(await engine.processDueCarts(admin), 0)
  assert.deepEqual(tables.integration_records.map(r => r.stage), ['open', 'expired'])
  tables.whatsapp_instances[0].status = 'connected'
  assert.equal(await engine.processDueCarts(admin), 1)
  assert.deepEqual([tables.integration_records[0].stage, sent[0].kind, sent[0].params], ['notified', 'stores_cart', ['Mona', 'Shop', 'https://s/c']])
  tables.integration_records.push({ ...cart(62, 1), created_at: '2025-01-01T00:00:00Z' })
  sendError = 'no_connected_number'
  await engine.processDueCarts(admin)
  assert.equal(tables.integration_records[2].stage, 'expired')
})

// ── Providers ───────────────────────────────────────────────────────────────

test('one unknown parcel does not end the round; refused keys do', async () => {
  const { trackEach, callingCode } = await import('@/lib/integrations/util')
  const one = (n: string) => n === 'bad' ? Promise.reject(new types.ConnectorError('not_found', 'x', 404)) : Promise.resolve({ trackingNumber: n, stage: 'in_transit' as const, description: '', events: [] })
  assert.deepEqual((await trackEach(['a', 'bad', 'b'], undefined, one)).map(r => r.stage), ['in_transit', 'unknown', 'in_transit'])
  await assert.rejects(trackEach(['a'], undefined, () => Promise.reject(new types.ConnectorError('auth_failed', 'x', 401))))
  assert.equal((await trackEach(['a', 'b'], Date.now() - 1, one)).length, 1)
  assert.deepEqual([callingCode('eg'), callingCode('CA'), callingCode('')], ['20', '1', ''])
})

test('Shopify: the country of the address, the parts of the total, and the parcel that arrived', async () => {
  const { mapOrder } = await import('@/lib/integrations/providers/shopify')
  const raw = {
    id: 5, name: '#5', currency: 'EGP', total_price: '110.00', total_tax: '10.00', taxes_included: true, shipping_lines: [{ price: '10.00' }], line_items: [{ name: 'A', quantity: 1, price: '100.00' }],
    phone: '01001234567', shipping_address: { country_code: 'EG', phone: '01001234567' }, fulfillment_status: 'fulfilled', fulfillments: [{ status: 'success', tracking_number: 'T', shipment_status: 'delivered' }],
  }
  const o = mapOrder(raw as never)
  assert.deepEqual([o.customer.phone, o.stage, o.taxTotal, o.shippingTotal, o.taxIncluded], ['201001234567', 'delivered', 10, 10, true])
  assert.equal(mapOrder({ ...raw, fulfillments: [{ status: 'success' }] } as never).stage, 'shipped')
  assert.equal(mapOrder({ ...raw, phone: '+966501234567', shipping_address: { country_code: 'EG' } } as never).customer.phone, '966501234567')
})
