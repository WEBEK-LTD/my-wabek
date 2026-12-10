#!/usr/bin/env node
// Checks of the store connectors (lib/integrations/providers/{salla,zid,shopify,trendyol,ikas}.ts)
// against mocked provider APIs. No network, no database.
//
//   node scripts/integrations-check-stores.mjs
//
// Imports the TypeScript sources with jiti (installed with the Next toolchain).
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'

process.removeAllListeners('warning')

const { default: createJiti } = await import('jiti')
const jiti = createJiti(import.meta.url)
const load = p => jiti(`../lib/integrations/providers/${p}.ts`)
const salla = load('salla')
const zid = load('zid')
const shopify = load('shopify')
const trendyol = load('trendyol')
const ikas = load('ikas')

let passed = 0
const failures = []
async function test(name, fn) {
  try { await fn(); passed++ } catch (e) { failures.push(`${name}: ${e.message}`) }
}

/** Mock HTTP: routes = [[matcher(url, req), response]]; records calls. */
function mockHttp(routes) {
  const calls = []
  const http = async req => {
    const qs = req.query ? '?' + Object.entries(req.query).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => `${k}=${v}`).join('&') : ''
    const url = req.url + qs
    calls.push({ ...req, fullUrl: url })
    for (const [match, res] of routes) {
      if (typeof match === 'string' ? url.includes(match) : match(url, req)) {
        const r = typeof res === 'function' ? res(req) : res
        const status = r.status ?? 200
        return { status, ok: status < 300, headers: r.headers || {}, data: r.data ?? null, text: JSON.stringify(r.data ?? '') }
      }
    }
    return { status: 404, ok: false, headers: {}, data: { message: 'no mock for ' + url }, text: '' }
  }
  return { http, calls }
}
const future = new Date(Date.now() + 3600e3).toISOString()
const ctxOf = (http, credentials = {}, settings = {}, extra = {}) => ({ http, credentials, settings, ...extra })
const wh = (body, headers = {}, query = {}) => ({ rawBody: typeof body === 'string' ? body : JSON.stringify(body), headers, query })

// ── Salla ──────────────────────────────────────────────────────────────
const sallaOrder = {
  id: 9001, reference_id: 1042, status: { slug: 'under_review', name: 'بإنتظار المراجعة' }, payment_method: 'cod',
  amounts: { total: { amount: 250, currency: 'SAR' } },
  customer: { id: 7, first_name: 'Sara', last_name: 'Ali', mobile: '501234567', mobile_code: '+966', email: 's@example.com' },
  items: [{ id: 1, name: 'Abaya', quantity: 2, sku: 'AB-1' }],
}
await test('salla order mapping + COD + phone', () => {
  const o = salla.mapOrder(sallaOrder)
  assert.equal(o.stage, 'pending'); assert.equal(o.isCod, true); assert.equal(o.number, '1042')
  assert.equal(o.customer.phone, '966501234567'); assert.equal(o.customer.name, 'Sara Ali')
  assert.equal(o.total.amount, 250); assert.equal(o.total.currency, 'SAR')
  assert.equal(salla.mapOrder({ ...sallaOrder, status: { slug: 'delivered' } }).stage, 'delivered')
  assert.equal(salla.mapOrder({ ...sallaOrder, status: { slug: 'canceled' } }).stage, 'cancelled')
  assert.equal(salla.mapOrder({ ...sallaOrder, payment_method: 'credit_card' }).isCod, false)
})
await test('salla signature', () => {
  const raw = JSON.stringify({ event: 'order.created', data: sallaOrder })
  const sig = createHmac('sha256', 'whsec').update(raw).digest('hex')
  const ctx = ctxOf(null, {}, {}, { platform: { SALLA_WEBHOOK_SECRET: 'whsec' } })
  assert.equal(salla.connector.verifyWebhook(wh(raw, { 'x-salla-signature': sig }), ctx), true)
  assert.equal(salla.connector.verifyWebhook(wh(raw, { 'x-salla-signature': sig.replace(/.$/, '0') === sig ? sig.replace(/.$/, '1') : sig.replace(/.$/, '0') }), ctx), false)
  assert.equal(salla.connector.verifyWebhook(wh(raw, { 'x-salla-signature': sig }), ctxOf(null)), false)
})
await test('salla webhooks parse', () => {
  const [a] = salla.connector.parseWebhook(wh({ event: 'order.created', data: sallaOrder }))
  assert.equal(a.kind, 'order.created'); assert.equal(a.order.externalId, '9001')
  const [b] = salla.connector.parseWebhook(wh({ event: 'abandoned.cart', data: { id: 5, total: { amount: 99, currency: 'SAR' }, customer: { id: 1, name: 'Omar', mobile: '+966555000111' }, checkout_url: 'https://s.salla.sa/c/5' } }))
  assert.equal(b.kind, 'cart.abandoned'); assert.equal(b.cart.checkoutUrl, 'https://s.salla.sa/c/5'); assert.equal(b.cart.customer.phone, '966555000111')
  const [c] = salla.connector.parseWebhook(wh({ event: 'app.store.authorize', merchant: 123, data: { access_token: 'at', refresh_token: 'rt', expires: 1893456000 } }))
  assert.equal(c.kind, 'app.authorized'); assert.equal(c.credentials.access_token, 'at'); assert.equal(c.externalAccountId, '123')
  assert.equal(c.credentials.expires_at, new Date(1893456000e3).toISOString())
  assert.equal(salla.connector.parseWebhook(wh({ event: 'app.uninstalled' }))[0].kind, 'app.uninstalled')
  assert.equal(salla.connector.parseWebhook(wh('nope'))[0].kind, 'ignored')
})
await test('salla pagination + status push', async () => {
  const { http, calls } = mockHttp([
    ['/admin/v2/orders?page=1', { data: { data: [sallaOrder], pagination: { currentPage: 1, totalPages: 3 } } }],
    ['/admin/v2/orders?page=3', { data: { data: [sallaOrder], pagination: { currentPage: 3, totalPages: 3 } } }],
    ['/orders/9001/status', { data: { success: true } }],
  ])
  const ctx = ctxOf(http, { access_token: 'at', expires_at: future })
  const p1 = await salla.connector.listOrders(ctx, null)
  assert.equal(p1.next, '2'); assert.equal(p1.items.length, 1)
  assert.equal((await salla.connector.listOrders(ctx, '3')).next, null)
  await salla.connector.pushOrderStatus(ctx, '9001', 'cancelled')
  const last = calls.at(-1)
  assert.equal(last.method, 'POST'); assert.equal(last.json.slug, 'canceled'); assert.equal(last.headers.Authorization, 'Bearer at')
})
await test('salla refreshes expired token', async () => {
  let saved = null
  const { http } = mockHttp([
    ['accounts.salla.sa/oauth2/token', { data: { access_token: 'new', refresh_token: 'rt2', expires_in: 1209600 } }],
    ['/admin/v2/customers', req => ({ data: { data: [{ id: 1, first_name: 'A', mobile: '0501234567' }], pagination: { currentPage: 1, totalPages: 1 } }, status: req.headers.Authorization === 'Bearer new' ? 200 : 401 })],
  ])
  const ctx = ctxOf(http, { access_token: 'old', refresh_token: 'rt', expires_at: new Date(Date.now() - 1000).toISOString() }, {},
    { oauthClient: { clientId: 'c', clientSecret: 's' }, onCredentials: c => { saved = c } })
  const p = await salla.connector.listCustomers(ctx, null)
  assert.equal(p.items[0].phone, '966501234567'); assert.equal(saved.access_token, 'new')
})
await test('salla oauth authorize url', () => {
  const u = new URL(salla.oauth.authorizeUrl({ clientId: 'cid', redirectUri: 'https://waabek.com/cb', state: 'st', settings: {} }))
  assert.equal(u.origin + u.pathname, 'https://accounts.salla.sa/oauth2/auth'); assert.equal(u.searchParams.get('state'), 'st')
})

// ── Zid ────────────────────────────────────────────────────────────────
const zidOrder = {
  id: 77, code: 'Z-1001', order_status: { code: 'new', name: 'جديد' }, payment: { method: { code: 'zid_cod', name: 'الدفع عند الاستلام' } },
  order_total: '180.50', currency_code: 'SAR', customer: { id: 3, name: 'Huda', mobile: '0551112222', email: 'h@example.com' },
  products: [{ id: 1, name: 'Oud', quantity: 1, price: 180.5 }],
}
await test('zid mapping + COD', () => {
  const o = zid.mapOrder(zidOrder)
  assert.equal(o.stage, 'pending'); assert.equal(o.isCod, true); assert.equal(o.customer.phone, '966551112222'); assert.equal(o.total.amount, 180.5)
  assert.equal(zid.mapOrder({ ...zidOrder, order_status: { code: 'indelivery' } }).stage, 'shipped')
})
await test('zid webhook parse by event query', () => {
  assert.equal(zid.connector.parseWebhook(wh(zidOrder, {}, { event: 'order.create' }))[0].kind, 'order.created')
  assert.equal(zid.connector.parseWebhook(wh(zidOrder, {}, { event: 'order.status.update' }))[0].kind, 'order.updated')
  assert.equal(zid.connector.parseWebhook(wh({ id: 3, name: 'Huda', mobile: '+966551112222' }, {}, { event: 'customer.create' }))[0].customer.phone, '966551112222')
  assert.equal(zid.connector.parseWebhook(wh({ id: 1 }, {}, { event: 'something' }))[0].kind, 'ignored')
})
await test('zid headers, pagination, register + push', async () => {
  const { http, calls } = mockHttp([
    ['/managers/store/orders?page=1', { data: { orders: Array(50).fill(zidOrder) } }],
    ['/managers/store/orders?page=2', { data: { orders: [zidOrder] } }],
    ['/managers/webhooks', { data: { ok: true } }],
    ['change-order-status', { data: { ok: true } }],
  ])
  const ctx = ctxOf(http, { access_token: 'mgr', authorization: 'auth', expires_at: future }, { store_id: '55' })
  assert.equal((await zid.connector.listOrders(ctx, null)).next, '2')
  assert.equal((await zid.connector.listOrders(ctx, '2')).next, null)
  assert.equal(calls[0].headers.Authorization, 'Bearer auth'); assert.equal(calls[0].headers['X-Manager-Token'], 'mgr')
  const r = await zid.connector.registerWebhooks(ctx, 'https://waabek.com/api/x?token=abc')
  assert.ok(r.registered.includes('order.create'))
  assert.ok(calls.find(c => c.json?.event === 'order.create').json.target_url.endsWith('?token=abc&event=order.create'))
  await zid.connector.pushOrderStatus(ctx, '77', 'shipped', { trackingNumber: 'TRK1' })
  assert.deepEqual(calls.at(-1).form, { order_status: 'indelivery', tracking_number: 'TRK1' })
})

// ── Shopify ────────────────────────────────────────────────────────────
const shopOrder = {
  id: 4500, name: '#1001', financial_status: 'pending', fulfillment_status: null, currency: 'AED', total_price: '320.00',
  payment_gateway_names: ['Cash on Delivery (COD)'], phone: null, email: 'm@example.com',
  customer: { id: 11, first_name: 'Mona', last_name: 'K', phone: null },
  shipping_address: { name: 'Mona K', phone: '+971 50 111 2233', address1: 'Street 1', city: 'Dubai', country_code: 'AE' },
  line_items: [{ id: 1, name: 'Bag', quantity: 1, price: '320.00', sku: 'BG' }], fulfillments: [],
}
await test('shopify mapping + COD + phone fallback', () => {
  const o = shopify.mapOrder(shopOrder)
  assert.equal(o.stage, 'pending'); assert.equal(o.isCod, true); assert.equal(o.customer.phone, '971501112233'); assert.equal(o.number, '#1001')
  assert.equal(o.customer.email, 'm@example.com')
  assert.equal(shopify.mapOrder({ ...shopOrder, financial_status: 'paid' }).stage, 'confirmed')
  assert.equal(shopify.mapOrder({ ...shopOrder, fulfillment_status: 'fulfilled', fulfillments: [{ tracking_number: 'T9', tracking_url: 'https://t/9', tracking_company: 'Aramex' }] }).trackingNumber, 'T9')
  assert.equal(shopify.mapOrder({ ...shopOrder, cancelled_at: '2026-01-01' }).stage, 'cancelled')
  assert.equal(shopify.mapOrder({ ...shopOrder, payment_gateway_names: ['shopify_payments'] }).isCod, false)
})
await test('shopify HMAC verify', () => {
  const raw = JSON.stringify(shopOrder)
  const sig = createHmac('sha256', 'shsecret').update(raw).digest('base64')
  const ctx = ctxOf(null, { api_secret: 'shsecret' })
  assert.equal(shopify.connector.verifyWebhook(wh(raw, { 'x-shopify-hmac-sha256': sig }), ctx), true)
  assert.equal(shopify.connector.verifyWebhook(wh(raw + ' ', { 'x-shopify-hmac-sha256': sig }), ctx), false)
  assert.equal(shopify.connector.verifyWebhook(wh(raw, {}), ctx), false)
})
await test('shopify webhook parse', () => {
  assert.equal(shopify.connector.parseWebhook(wh(shopOrder, { 'x-shopify-topic': 'orders/create' }))[0].kind, 'order.created')
  assert.equal(shopify.connector.parseWebhook(wh(shopOrder, { 'x-shopify-topic': 'orders/cancelled' }))[0].kind, 'order.updated')
  const [c] = shopify.connector.parseWebhook(wh({ id: 8, token: 'tk', abandoned_checkout_url: 'https://s/recover', phone: '+971501112233', total_price: '10', currency: 'AED', line_items: [] }, { 'x-shopify-topic': 'checkouts/update' }))
  assert.equal(c.kind, 'cart.abandoned'); assert.equal(c.cart.checkoutUrl, 'https://s/recover'); assert.equal(c.cart.customer.phone, '971501112233')
  assert.equal(shopify.connector.parseWebhook(wh({ id: 8, completed_at: 'x' }, { 'x-shopify-topic': 'checkouts/update' }))[0].kind, 'ignored')
})
await test('shopify Link pagination', async () => {
  assert.equal(shopify.nextPageInfo('<https://x.myshopify.com/admin/api/2024-10/orders.json?limit=250&page_info=abc123>; rel="next"'), 'abc123')
  assert.equal(shopify.nextPageInfo('<https://x/orders.json?page_info=p0>; rel="previous", <https://x/orders.json?page_info=n1&limit=250>; rel="next"'), 'n1')
  assert.equal(shopify.nextPageInfo(undefined), null)
  const { http, calls } = mockHttp([
    ['page_info=abc', { data: { orders: [shopOrder] }, headers: {} }],
    ['/orders.json', { data: { orders: [shopOrder] }, headers: { link: '<https://shop.myshopify.com/admin/api/2024-10/orders.json?limit=250&page_info=abc>; rel="next"' } }],
  ])
  const ctx = ctxOf(http, { access_token: 'shpat' }, { shop_domain: 'https://Shop.myshopify.com/admin' })
  const p1 = await shopify.connector.listOrders(ctx, null, '2026-01-01T00:00:00Z')
  assert.equal(p1.next, 'abc'); assert.ok(calls[0].fullUrl.startsWith('https://shop.myshopify.com/admin/api/2024-10/orders.json'))
  assert.ok(calls[0].fullUrl.includes('status=any')); assert.equal(calls[0].headers['X-Shopify-Access-Token'], 'shpat')
  const p2 = await shopify.connector.listOrders(ctx, 'abc')
  assert.equal(p2.next, null); assert.ok(!calls[1].fullUrl.includes('status='))
})
await test('shopify push: tag keeps existing, cancel, fulfil', async () => {
  const { http, calls } = mockHttp([
    ['/orders/4500.json', req => req.method === 'PUT' ? { data: {} } : { data: { order: { id: 4500, tags: 'vip, wholesale' } } }],
    ['/orders/4500/cancel.json', { data: {} }],
    ['/fulfillment_orders.json', { data: { fulfillment_orders: [{ id: 91, status: 'open' }, { id: 92, status: 'closed' }] } }],
    ['/fulfillments.json', { data: {} }],
  ])
  const ctx = ctxOf(http, { access_token: 'shpat' }, { shop_domain: 'shop' })
  await shopify.connector.pushOrderStatus(ctx, '4500', 'confirmed')
  assert.equal(calls.at(-1).json.order.tags, 'vip, wholesale, wabek-cod-confirmed')
  await shopify.connector.pushOrderStatus(ctx, '4500', 'cancelled')
  assert.ok(calls.at(-1).url.endsWith('/orders/4500/cancel.json'))
  await shopify.connector.pushOrderStatus(ctx, '4500', 'shipped', { trackingNumber: 'AWB1', carrier: 'Aramex' })
  assert.deepEqual(calls.at(-1).json.fulfillment.line_items_by_fulfillment_order, [{ fulfillment_order_id: 91 }])
  assert.equal(calls.at(-1).json.fulfillment.tracking_info.number, 'AWB1')
})
await test('shopify register webhooks treats 422 as registered', async () => {
  const { http } = mockHttp([['/webhooks.json', req => (req.json.webhook.topic === 'orders/create' ? { status: 422, data: { errors: 'taken' } } : { status: 201, data: {} })]])
  const r = await shopify.connector.registerWebhooks(ctxOf(http, { access_token: 'x' }, { shop_domain: 'shop' }), 'https://waabek.com/h')
  assert.equal(r.registered.length, shopify.SHOPIFY_TOPICS.length)
})

// ── Trendyol ───────────────────────────────────────────────────────────
const tyPkg = {
  id: 3300, orderNumber: '987654', status: 'Created', totalPrice: 499.9, currencyCode: 'TRY', customerFirstName: 'Ayşe', customerLastName: 'Y',
  customerId: 12, lines: [{ id: 1, productName: 'Kazak', quantity: 1, price: 499.9, merchantSku: 'KZ' }], cargoTrackingNumber: 7001, orderDate: 1767225600000,
}
await test('trendyol mapping (no phone, not COD)', () => {
  const o = trendyol.mapPackage(tyPkg)
  assert.equal(o.stage, 'confirmed'); assert.equal(o.customer.phone, ''); assert.equal(o.isCod, false); assert.equal(o.trackingNumber, '7001')
  assert.equal(o.externalId, '3300'); assert.equal(o.createdAt, '2026-01-01T00:00:00.000Z')
  assert.equal(trendyol.mapPackage({ ...tyPkg, status: 'Delivered' }).stage, 'delivered')
  assert.equal(trendyol.connector.parseWebhook(wh({}))[0].kind, 'ignored')
})
await test('trendyol auth, paging, picking push', async () => {
  const { http, calls } = mockHttp([
    [(u, r) => r.method === 'PUT', { data: {} }],
    ['shipmentPackageIds=3300', { data: { content: [tyPkg] } }],
    ['/orders?page=0', { data: { content: [tyPkg], totalPages: 2 } }],
    ['/orders?page=1', { data: { content: [tyPkg], totalPages: 2 } }],
  ])
  const ctx = ctxOf(http, { api_key: 'k', api_secret: 's' }, { seller_id: '123' })
  assert.equal((await trendyol.connector.listOrders(ctx, null)).next, '1')
  assert.equal((await trendyol.connector.listOrders(ctx, '1')).next, null)
  assert.equal(calls[0].headers.Authorization, 'Basic ' + Buffer.from('k:s').toString('base64'))
  assert.equal(calls[0].headers['User-Agent'], '123 - SelfIntegration')
  assert.ok(calls[0].url.startsWith('https://apigw.trendyol.com/integration/order/sellers/123/orders'))
  await trendyol.connector.pushOrderStatus(ctx, '3300', 'processing')
  assert.deepEqual(calls.at(-1).json, { lines: [{ lineId: 1, quantity: 1 }], params: {}, status: 'Picking' })
  await assert.rejects(() => trendyol.connector.pushOrderStatus(ctx, '3300', 'shipped'), e => e.code === 'unsupported_status')
  await assert.rejects(() => trendyol.connector.verify(ctxOf(http, {}, { seller_id: 'abc' })), e => e.code === 'invalid_settings')
})

// ── ikas ───────────────────────────────────────────────────────────────
const ikasOrder = {
  id: 'o-1', orderNumber: '1005', status: 'CREATED', orderPaymentStatus: 'WAITING', orderPackageStatus: 'UNFULFILLED', totalFinalPrice: 750,
  currencyCode: 'TRY', createdAt: 1767225600000, customer: { id: 'c-1', firstName: 'Mehmet', lastName: 'D', phone: '0532 111 22 33' },
  paymentMethods: [{ type: 'CASH_ON_DELIVERY' }], orderLineItems: [{ id: 'l1', quantity: 1, finalPrice: 750, variant: { name: 'Ayakkabı', sku: 'AY' } }],
}
await test('ikas mapping + COD + TR phone', () => {
  const o = ikas.mapOrder(ikasOrder)
  assert.equal(o.stage, 'pending'); assert.equal(o.isCod, true); assert.equal(o.customer.phone, '905321112233'); assert.equal(o.createdAt, '2026-01-01T00:00:00.000Z')
  assert.equal(ikas.mapOrder({ ...ikasOrder, orderPaymentStatus: 'PAID', paymentMethods: [{ type: 'CREDIT_CARD' }] }).stage, 'confirmed')
  assert.equal(ikas.mapOrder({ ...ikasOrder, orderPackageStatus: 'FULFILLED' }).stage, 'shipped')
  assert.equal(ikas.mapOrder({ ...ikasOrder, status: 'CANCELLED' }).stage, 'cancelled')
})
await test('ikas webhook parse (data as JSON string)', () => {
  const ctx = ctxOf(null, {}, { store_name: 'mystore' })
  const [a] = ikas.connector.parseWebhook(wh({ scope: 'store/order/created', data: JSON.stringify(ikasOrder) }), ctx)
  assert.equal(a.kind, 'order.created'); assert.equal(a.order.number, '1005')
  const [b] = ikas.connector.parseWebhook(wh({ scope: 'store/customer/updated', data: JSON.stringify({ id: 'c', firstName: 'A', phone: '+905321112233' }) }), ctx)
  assert.equal(b.customer.phone, '905321112233')
  const [c] = ikas.connector.parseWebhook(wh({ scope: 'store/cart/updated', data: JSON.stringify({ id: 'cart9', status: 'ACTIVE', customer: { phone: '05321112233' } }) }), ctx)
  assert.equal(c.kind, 'cart.abandoned'); assert.ok(c.cart.checkoutUrl.startsWith('https://mystore.myikas.com/'))
})
await test('ikas token caching + graphql paging', async () => {
  let saved = null
  const { http, calls } = mockHttp([
    ['/api/admin/oauth/token', { data: { access_token: 'tok', expires_in: 14400 } }],
    ['/admin/graphql', req => ({ data: { data: { listOrder: { hasNext: req.json.variables.pagination.page === 1, data: [ikasOrder] } } } })],
  ])
  const ctx = ctxOf(http, { client_id: 'cid', client_secret: 'sec' }, { store_name: 'MyStore.myikas.com' }, { onCredentials: c => { saved = c } })
  const p1 = await ikas.connector.listOrders(ctx, null)
  assert.equal(p1.next, '2'); assert.equal(saved.access_token, 'tok')
  const p2 = await ikas.connector.listOrders(ctx, '2')
  assert.equal(p2.next, null)
  assert.equal(calls.filter(c => c.url.includes('oauth/token')).length, 1, 'token fetched once')
  assert.equal(calls[0].url, 'https://mystore.myikas.com/api/admin/oauth/token')
  assert.equal(calls.at(-1).headers.Authorization, 'Bearer tok')
})
await test('ikas graphql errors surface', async () => {
  const { http } = mockHttp([['/admin/graphql', { data: { errors: [{ message: 'bad field' }] } }]])
  const ctx = ctxOf(http, { access_token: 't', expires_at: future }, { store_name: 's' })
  await assert.rejects(() => ikas.connector.listCustomers(ctx, null), e => e.code === 'provider_error' && /bad field/.test(e.message))
})

if (failures.length) {
  console.error(failures.map(f => '✗ ' + f).join('\n'))
  console.error(`\n${failures.length} failed, ${passed} passed`)
  process.exit(1)
}
console.log(`ok ${passed} tests`)
