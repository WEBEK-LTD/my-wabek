#!/usr/bin/env node
// Checks of the carrier / accounting / CRM / HubSpot connectors
// (lib/integrations/providers) against mocked provider answers. No network.
//
//   node scripts/integrations-check-others.mjs
//
// Loads the TypeScript modules with jiti (the provider files use extensionless
// relative imports, which Node's native type stripping cannot resolve).
process.removeAllListeners('warning')
const { default: createJiti } = await import('jiti')
const jiti = createJiti(import.meta.url, { interopDefault: true })
const load = p => jiti(`../lib/integrations/providers/${p}.ts`)

let passed = 0
const failures = []
async function test(name, fn) {
  try { await fn(); passed++ } catch (e) { failures.push(`${name}: ${e?.stack || e}`) }
}
function eq(a, b, msg = '') {
  const A = JSON.stringify(a), B = JSON.stringify(b)
  if (A !== B) throw new Error(`${msg} expected ${B} got ${A}`)
}
function ok(v, msg = 'expected truthy') { if (!v) throw new Error(msg) }

/** Mock http: routes = [[matcher(req) | substring, response | (req) => response]]. Records calls. */
function mockHttp(routes) {
  const calls = []
  const http = async req => {
    calls.push(req)
    const url = req.url + (req.query ? '?' + new URLSearchParams(Object.entries(req.query).filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => [k, String(v)])).toString() : '')
    for (const [m, res] of routes) {
      if (typeof m === 'string' ? url.includes(m) : m(req, url)) {
        const r = typeof res === 'function' ? res(req, url) : res
        const status = r.status ?? 200
        const data = r.data ?? null
        return { status, ok: status >= 200 && status < 300, headers: {}, data, text: r.text ?? (typeof data === 'string' ? data : JSON.stringify(data)) }
      }
    }
    throw new Error('unmocked ' + (req.method || 'GET') + ' ' + url)
  }
  return { http, calls }
}
const ctxOf = (http, settings = {}, credentials = {}, extra = {}) => ({ http, settings, credentials, ...extra })

// ── Aramex ────────────────────────────────────────────────────────────────
const aramex = load('aramex')
const aramexCtx = http => ctxOf(http, { username: 'u@x.com', account_number: '123', account_entity: 'ruh', account_country: 'sa' }, { password: 'pw', account_pin: '999' })
const shipReq = { reference: 'ORD-1042', receiver: { name: 'Sara Ali', phone: '966501234567', city: 'Riyadh', line1: 'King Fahd Rd', country: 'SA' }, weightKg: 1.5, pieces: 1, codAmount: 250, currency: 'SAR' }

await test('aramex create request shape + result', async () => {
  const { http, calls } = mockHttp([['CreateShipments', { data: { HasErrors: false, Shipments: [{ ID: '44012345678', HasErrors: false, ShipmentLabel: { LabelURL: 'https://label/x.pdf' } }] } }]])
  const r = await aramex.connector.createShipment(aramexCtx(http), shipReq)
  const body = calls[0].json
  eq(body.ClientInfo.AccountEntity, 'RUH'); eq(body.ClientInfo.Source, 24); eq(body.ClientInfo.AccountPin, '999')
  eq(body.Shipments[0].Reference1, 'ORD-1042')
  eq(body.Shipments[0].Details.Services, 'CODS'); eq(body.Shipments[0].Details.CashOnDeliveryAmount.Value, 250)
  eq(body.Shipments[0].Details.ProductGroup, 'DOM')
  eq(body.Shipments[0].Consignee.Contact.PhoneNumber1, '966501234567')
  eq(r.trackingNumber, '44012345678'); eq(r.labelUrl, 'https://label/x.pdf'); ok(r.trackingUrl.includes('44012345678'))
})
await test('aramex create with errors throws', async () => {
  const { http } = mockHttp([['CreateShipments', { data: { HasErrors: true, Shipments: [{ HasErrors: true, Notifications: [{ Code: 'ERR52', Message: 'Bad city' }] }] } }]])
  let threw = false
  try { await aramex.connector.createShipment(aramexCtx(http), shipReq) } catch (e) { threw = e.code === 'provider_error' && /ERR52/.test(e.detail) }
  ok(threw, 'should throw provider_error')
})
await test('aramex tracking stage mapping', async () => {
  const { http } = mockHttp([['TrackShipments', { data: { TrackingResults: [{ Key: 'A1', Value: [
    { UpdateCode: 'SH014', UpdateDescription: 'Record created', UpdateDateTime: '/Date(1700000000000+0300)/' },
    { UpdateCode: 'SH003', UpdateDescription: 'Out for Delivery', UpdateDateTime: '/Date(1700100000000+0300)/', UpdateLocation: 'Riyadh' },
  ] }] } }]])
  const [t] = await aramex.connector.track(aramexCtx(http), ['A1'])
  eq(t.stage, 'out_for_delivery'); eq(t.events.length, 2); eq(t.events[0].location, 'Riyadh')
  eq(aramex.aramexDate('/Date(1700000000000+0300)/'), new Date(1700000000000).toISOString())
})
await test('aramex verify auth error', async () => {
  const { http } = mockHttp([['TrackShipments', { data: { HasErrors: true, Notifications: [{ Code: 'ERR01', Message: 'Invalid username or password' }] } }]])
  let code = ''
  try { await aramex.connector.verify(aramexCtx(http)) } catch (e) { code = e.code }
  eq(code, 'auth_failed')
})

// ── SMSA ──────────────────────────────────────────────────────────────────
const smsa = load('smsa')
await test('smsa sandbox host, apikey header, tracking codes', async () => {
  const { http, calls } = mockHttp([['/api/track/single/290', { data: [{ isDelivered: false, Scans: [
    { ScanType: 'PU', ScanDescription: 'Picked up', ScanDateTime: '2026-12-01T10:00:00' },
    { ScanType: 'OD', ScanDescription: 'Out for delivery', ScanDateTime: '2026-12-02T09:00:00', City: 'Jeddah' },
  ] }] }]])
  const [t] = await smsa.connector.track(ctxOf(http, { environment: 'sandbox' }, { api_key: 'K' }), ['290'])
  ok(calls[0].url.startsWith('https://ecomapissandbox.smsaexpress.com')); eq(calls[0].headers.apikey, 'K')
  eq(t.stage, 'out_for_delivery'); eq(t.events[0].location, 'Jeddah')
})
await test('smsa create returns sawb', async () => {
  const { http, calls } = mockHttp([['/api/shipment/b2c/new', { data: { sawb: '231200000001' } }]])
  const r = await smsa.connector.createShipment(ctxOf(http, {}, { api_key: 'K' }), shipReq)
  eq(r.trackingNumber, '231200000001'); eq(calls[0].json.CODAmount, 250); eq(calls[0].json.OrderNumber, 'ORD-1042')
})

// ── Bosta ─────────────────────────────────────────────────────────────────
const bosta = load('bosta')
await test('bosta state codes + tracking', async () => {
  eq(bosta.bostaStage(45), 'delivered'); eq(bosta.bostaStage({ code: 41, value: 'Out for delivery' }), 'out_for_delivery'); eq(bosta.bostaStage(999, 'Returned to business'), 'returned')
  const { http, calls } = mockHttp([['/deliveries/business/7788', { data: { data: { trackingNumber: '7788', state: { code: 24, value: 'In transit' } } } }]])
  const [t] = await bosta.connector.track(ctxOf(http, {}, { api_key: 'BK' }), ['7788'])
  eq(t.stage, 'in_transit'); eq(calls[0].headers.Authorization, 'BK')
})
await test('bosta webhook → shipment.update', async () => {
  const ev = bosta.connector.parseWebhook({ headers: {}, query: {}, rawBody: JSON.stringify({ trackingNumber: '7788', state: 45, timeStamp: 1700000000000 }) }, ctxOf(null))
  eq(ev[0].kind, 'shipment.update'); eq(ev[0].tracking.stage, 'delivered'); ok(ev[0].tracking.deliveredAt)
  eq(bosta.connector.parseWebhook({ headers: {}, query: {}, rawBody: '{}' }, ctxOf(null))[0].kind, 'ignored')
})
await test('bosta create body', async () => {
  const { http, calls } = mockHttp([['/api/v2/deliveries', { data: { data: { trackingNumber: '9911' } } }]])
  const r = await bosta.connector.createShipment(ctxOf(http, { pickup_city: 'Cairo' }, { api_key: 'BK' }), { ...shipReq, receiver: { ...shipReq.receiver, city: '' } })
  eq(r.trackingNumber, '9911'); eq(calls[0].json.cod, 250); eq(calls[0].json.receiver.firstName, 'Sara'); eq(calls[0].json.dropOffAddress.city, 'Cairo'); eq(calls[0].json.businessReference, 'ORD-1042')
})

// ── Yurtiçi Kargo ─────────────────────────────────────────────────────────
const yk = load('yurtici')
const ykCtx = http => ctxOf(http, { username: 'TESTUSER', environment: 'test' }, { password: 'p<w' })
await test('yurtici XML build', async () => {
  const xml = yk.buildCreateXml(ykCtx(null), { ...shipReq, reference: 'ord-10/42', receiver: { ...shipReq.receiver, name: 'A & B' } })
  ok(xml.includes('<cargoKey>ORD1042</cargoKey>'), 'cargoKey'); ok(xml.includes('<receiverCustName>A &amp; B</receiverCustName>'), 'escape')
  ok(xml.includes('<wsPassword>p&lt;w</wsPassword>'), 'password escaped'); ok(xml.includes('<ttInvoiceAmount>250</ttInvoiceAmount>'), 'cod')
  ok(yk.endpoint(ykCtx(null)).includes('testws.yurticikargo.com'))
  ok(yk.buildQueryXml(ykCtx(null), ['K1', 'K2']).includes('<keys>K1</keys><keys>K2</keys>'))
})
await test('yurtici XML parse + track', async () => {
  const resp = `<S:Envelope><S:Body><ns2:queryShipmentResponse><ShippingDeliveryVO><outFlag>0</outFlag>
    <shippingDeliveryDetailVO><cargoKey>K1</cargoKey><operationStatus>DLV</operationStatus><operationMessage>Teslim edildi</operationMessage>
      <shippingDeliveryItemDetailVO><invDocCargoVOArray><eventName>Kargo teslim edildi</eventName><eventDate>20261202</eventDate><eventTime>143000</eventTime><unitName>KADIKOY</unitName></invDocCargoVOArray>
      <invDocCargoVOArray><eventName>Transfer merkezinden çıkış</eventName><eventDate>20261201</eventDate><eventTime>090000</eventTime><unitName>ISTANBUL TM</unitName></invDocCargoVOArray></shippingDeliveryItemDetailVO>
    </shippingDeliveryDetailVO>
    <shippingDeliveryDetailVO><cargoKey>K2</cargoKey><operationStatus>IND</operationStatus><operationMessage>Yolda</operationMessage></shippingDeliveryDetailVO>
  </ShippingDeliveryVO></ns2:queryShipmentResponse></S:Body></S:Envelope>`
  const { http, calls } = mockHttp([['ShippingOrderDispatcherServices', { text: resp, data: resp }]])
  const out = await yk.connector.track(ykCtx(http), ['K1', 'K2', 'K3'])
  eq(out.map(o => o.stage), ['delivered', 'in_transit', 'unknown'])
  eq(out[0].events[0].at, '2026-12-02T14:30:00+03:00'); eq(out[0].events[0].location, 'KADIKOY'); eq(out[0].deliveredAt, '2026-12-02T14:30:00+03:00')
  eq(calls[0].headers['Content-Type'], 'text/xml; charset=utf-8')
})
await test('yurtici outFlag error → throws', async () => {
  const resp = '<x><outFlag>1</outFlag><outResult>Kullanıcı adı veya şifre hatalı</outResult></x>'
  const { http } = mockHttp([['ShippingOrderDispatcherServices', { text: resp, data: resp }]])
  let code = ''
  try { await yk.connector.createShipment(ykCtx(http), shipReq) } catch (e) { code = e.code }
  eq(code, 'auth_failed')
})

// ── MNG Kargo ─────────────────────────────────────────────────────────────
const mng = load('mng')
await test('mng token cached + tracking', async () => {
  let saved = null
  const { http, calls } = mockHttp([
    ['/mngapi/api/token', { data: { jwt: 'JWT1', jwtExpireDate: new Date(Date.now() + 3600e3).toISOString() } }],
    ['/trackshipment/R1', { data: [{ shipmentStatusCode: '5', eventStatus: 'Teslim edildi', eventDateTime: '2026-12-03T10:00:00' }] }],
  ])
  const ctx = ctxOf(http, { client_id: 'CID', customer_number: '777' }, { client_secret: 'CS', password: 'P' }, { onCredentials: c => { saved = c } })
  const [t] = await mng.connector.track(ctx, ['R1'])
  eq(t.stage, 'delivered'); eq(saved.access_token, 'JWT1')
  eq(calls[0].json, { customerNumber: '777', password: 'P', identityType: 1 }); eq(calls[0].headers['X-IBM-Client-Id'], 'CID')
  eq(calls[1].headers.Authorization, 'Bearer JWT1')
  await mng.connector.track(ctx, ['R1'])
  eq(calls.filter(c => c.url.endsWith('/token')).length, 1, 'token reused')
})

// ── Daftra / Qoyod / Xero / QuickBooks status mapping ─────────────────────
const daftra = load('daftra'), qoyod = load('qoyod'), xero = load('xero'), qbo = load('quickbooks')
await test('invoice status mapping', async () => {
  eq(daftra.mapDaftraInvoice({ id: 5, payment_status: '2' }, 'acme').status, 'paid')
  eq(daftra.mapDaftraInvoice({ id: 5, payment_status: '1' }, 'acme').status, 'partial')
  eq(daftra.mapDaftraInvoice({ id: 5, draft: '1', payment_status: '0' }, 'acme').status, 'draft')
  eq(qoyod.qoyodStatus('Approved'), 'unpaid'); eq(qoyod.qoyodStatus('Paid'), 'paid'); eq(qoyod.qoyodStatus('Partially Paid'), 'partial'); eq(qoyod.qoyodStatus('Draft'), 'draft')
  eq(xero.xeroStatus({ Status: 'AUTHORISED', AmountPaid: 0 }), 'unpaid'); eq(xero.xeroStatus({ Status: 'AUTHORISED', AmountPaid: 10 }), 'partial'); eq(xero.xeroStatus({ Status: 'PAID' }), 'paid'); eq(xero.xeroStatus({ Status: 'VOIDED' }), 'void')
  eq(qbo.qboStatus({ TotalAmt: 100, Balance: 0 }), 'paid'); eq(qbo.qboStatus({ TotalAmt: 100, Balance: 40 }), 'partial'); eq(qbo.qboStatus({ TotalAmt: 100, Balance: 100 }), 'unpaid')
})
const invReq = { reference: 'ORD-1042', customer: { externalId: 'w1', name: 'Sara Ali', phone: '966501234567', email: 'sara@example.com' }, currency: 'SAR', issueDate: '2026-12-10', lines: [{ description: 'Abaya', quantity: 2, unitPrice: 125 }], eInvoice: true }
await test('daftra createInvoice: finds client, posts invoice', async () => {
  const { http, calls } = mockHttp([
    [(r, u) => u.includes('/clients.json') && u.includes('filter%5Bphone1%5D'), { data: { data: [{ Client: { id: 76, phone1: '+966555555555' } }, { Client: { id: 77, phone1: '+966 50 123 4567' } }] } }],
    [(r, u) => r.method === 'POST' && u.includes('/invoices.json'), { data: { result: 'successful', id: 501 } }],
    ['/invoices/501.json', { data: { data: { Invoice: { id: 501, no: '0001', payment_status: '0' } } } }],
  ])
  const r = await daftra.connector.createInvoice(ctxOf(http, { subdomain: 'acme' }, { api_key: 'DK' }), invReq)
  eq(r.externalId, '501'); eq(r.status, 'unpaid'); eq(r.number, '0001')
  const post = calls.find(c => c.method === 'POST'); eq(post.json.Invoice.client_id, 77); eq(post.json.InvoiceItem[0].quantity, 2); eq(post.headers.APIKEY, 'DK')
  ok(post.url.startsWith('https://acme.daftra.com/api2/'))
})
await test('qoyod createInvoice approved for e-invoice', async () => {
  const { http, calls } = mockHttp([
    [(r, u) => !r.method && u.includes('/customers'), { data: { customers: [] } }],
    [(r, u) => r.method === 'POST' && u.endsWith('/customers'), { data: { contact: { id: 9 } } }],
    ['/products', { data: { products: [{ id: 3 }] } }],
    ['/inventories', { data: { inventories: [{ id: 1 }] } }],
    [(r, u) => r.method === 'POST' && u.endsWith('/invoices'), { data: { invoice: { id: 44, reference: 'ORD-1042', status: 'Approved', qrcode_string: 'AQ...' } } }],
  ])
  const r = await qoyod.connector.createInvoice(ctxOf(http, {}, { api_key: 'QK' }), invReq)
  const inv = calls.find(c => c.method === 'POST' && c.url.endsWith('/invoices')).json.invoice
  eq(inv.status, 'Approved'); eq(inv.contact_id, '9'); eq(inv.inventory_id, '1'); eq(inv.line_items[0].product_id, '3'); eq(inv.line_items[0].tax_percent, 15)
  eq(r.status, 'unpaid'); eq(r.eInvoiceStatus, 'issued')
})

// ── OAuth: authorize URLs + refresh via accessToken() ─────────────────────
const zoho = load('zoho_crm'), foodics = load('foodics'), { accessToken } = load('_oauth')
await test('oauth authorize urls', async () => {
  const p = { clientId: 'CID', redirectUri: 'https://waabek.com/cb', state: 'ST', settings: {} }
  const x = new URL(xero.oauth.authorizeUrl(p)); eq(x.host, 'login.xero.com'); ok(x.searchParams.get('scope').includes('offline_access')); eq(x.searchParams.get('state'), 'ST')
  const q = new URL(qbo.oauth.authorizeUrl(p)); eq(q.host, 'appcenter.intuit.com'); eq(q.searchParams.get('scope'), 'com.intuit.quickbooks.accounting')
  const z = new URL(zoho.oauth.authorizeUrl({ ...p, settings: { dc: 'sa' } })); eq(z.host, 'accounts.zoho.sa'); eq(z.searchParams.get('access_type'), 'offline'); eq(z.searchParams.get('prompt'), 'consent')
  eq(new URL(zoho.oauth.authorizeUrl({ ...p, settings: { dc: 'evil.com/' } })).host, 'accounts.zoho.com')
  const f = new URL(foodics.oauth.authorizeUrl(p)); eq(f.host, 'console.foodics.com'); eq(f.searchParams.get('client_id'), 'CID')
})
await test('token refresh through accessToken()', async () => {
  let saved = null
  const { http, calls } = mockHttp([['identity.xero.com/connect/token', { data: { access_token: 'NEW', refresh_token: 'R2', expires_in: 1800 } }]])
  const ctx = ctxOf(http, { tenant_id: 'T' }, { access_token: 'OLD', refresh_token: 'R1', expires_at: new Date(Date.now() + 30e3).toISOString() },
    { oauthClient: { clientId: 'C', clientSecret: 'S' }, onCredentials: c => { saved = c } })
  eq(await accessToken(ctx, xero.oauth), 'NEW'); eq(saved.refresh_token, 'R2'); eq(calls[0].form.grant_type, 'refresh_token')
  ok(calls[0].headers.Authorization.startsWith('Basic '))
  eq(await accessToken(ctx, xero.oauth), 'NEW'); eq(calls.length, 1, 'fresh token reused')
})
await test('zoho refresh keeps refresh token', async () => {
  const { http } = mockHttp([['accounts.zoho.eu/oauth/v2/token', { data: { access_token: 'Z2', expires_in: 3600 } }]])
  const ctx = ctxOf(http, { dc: 'eu', api_domain: 'https://www.zohoapis.eu' }, { access_token: 'Z1', refresh_token: 'ZR', expires_at: '2000-01-01T00:00:00Z' }, { oauthClient: { clientId: 'C', clientSecret: 'S' } })
  eq(await accessToken(ctx, zoho.oauth), 'Z2'); eq(ctx.credentials.refresh_token, 'ZR')
})
await test('quickbooks exchangeCode needs realmId', async () => {
  const { http } = mockHttp([['tokens/bearer', { data: { access_token: 'A', refresh_token: 'R', expires_in: 3600 } }]])
  const r = await qbo.oauth.exchangeCode(http, { clientId: 'C', clientSecret: 'S', redirectUri: 'u', code: 'c', settings: {}, query: { realmId: '4620' } })
  eq(r.settings.realm_id, '4620'); eq(r.accountId, '4620')
  let threw = false
  try { await qbo.oauth.exchangeCode(http, { clientId: 'C', clientSecret: 'S', redirectUri: 'u', code: 'c', settings: {}, query: {} }) } catch { threw = true }
  ok(threw)
})

// ── Zoho CRM upsert ───────────────────────────────────────────────────────
await test('zoho new contact body + call', async () => {
  eq(zoho.contactBody({ externalId: '', name: 'Sara Ali', phone: '966501234567', email: 's@x.com' }),
    { data: [{ Last_Name: 'Ali', First_Name: 'Sara', Email: 's@x.com', Mobile: '+966501234567', Phone: '+966501234567' }] })
  eq(zoho.contactBody({ externalId: '', name: '', phone: '966500000000' }).data[0].Last_Name, '+966500000000')
  const { http, calls } = mockHttp([['/crm/v6/Contacts/search', { status: 204 }], ['/crm/v6/Contacts', { data: { data: [{ status: 'success', details: { id: '55001' } } ] } }]])
  const r = await zoho.connector.upsertContact(ctxOf(http, { api_domain: 'https://www.zohoapis.sa' }, { access_token: 'Z', expires_at: new Date(Date.now() + 3600e3).toISOString() }), { externalId: '', name: 'Sara', phone: '966501234567' })
  eq(r.externalId, '55001'); ok(calls[0].url.startsWith('https://www.zohoapis.sa/crm/v6/')); eq(calls[0].headers.Authorization, 'Zoho-oauthtoken Z')
})
await test('zoho contacts paging cursor', async () => {
  const { http } = mockHttp([['/crm/v6/Contacts', { data: { data: [{ id: '1', First_Name: 'A', Last_Name: 'B', Mobile: '+971501112222' }], info: { more_records: true, page: 1, next_page_token: 'TOK' } } }]])
  const p = await zoho.connector.listContacts(ctxOf(http, {}, { access_token: 'Z' }), null)
  eq(p.next, 't:TOK'); eq(p.items[0].phone, '971501112222'); eq(p.items[0].name, 'A B')
})

// ── Odoo JSON-RPC ─────────────────────────────────────────────────────────
const odoo = load('odoo')
await test('odoo login + sale order create call shapes', async () => {
  const { http, calls } = mockHttp([[(r, u) => u === 'https://acme.odoo.com/jsonrpc', req => {
    const { service, method, args } = req.json.params
    if (service === 'common' && method === 'login') return { data: { result: 7 } }
    const [, , , model, m] = args
    if (model === 'res.partner' && m === 'fields_get') return { data: { result: { mobile: { type: 'char' } } } }
    if (model === 'res.partner' && m === 'search_read') return { data: { result: [] } }
    if (model === 'res.partner' && m === 'create') return { data: { result: 31 } }
    if (model === 'sale.order' && m === 'create') return { data: { result: 900 } }
    if (model === 'sale.order' && m === 'read') return { data: { result: [{ id: 900, name: 'S00900' }] } }
    return { data: { error: { message: 'unexpected ' + model + '.' + m } } }
  }]])
  const ctx = ctxOf(http, { url: 'https://acme.odoo.com/', database: 'acme', username: 'admin@acme.com' }, { api_key: 'OK' })
  const r = await odoo.connector.createSaleOrder(ctx, { externalId: 'd1', title: 'Deal 1', won: true, contact: { externalId: '', name: 'Sara', phone: '966501234567' } }, [{ description: 'Setup', quantity: 1, unitPrice: 500 }])
  eq(r, { externalId: '900', number: 'S00900' })
  eq(calls[0].json.params, { service: 'common', method: 'login', args: ['acme', 'admin@acme.com', 'OK'] })
  const so = calls.find(c => c.json.params.args?.[3] === 'sale.order' && c.json.params.args?.[4] === 'create').json.params.args
  eq(so.slice(0, 3), ['acme', 7, 'OK']); eq(so[5][0].partner_id, 31); eq(so[5][0].order_line, [[0, 0, { name: 'Setup', product_uom_qty: 1, price_unit: 500 }]])
  eq(calls.filter(c => c.json.params.method === 'login').length, 1, 'uid cached')
})
await test('odoo auth error + https only', async () => {
  const { http } = mockHttp([['/jsonrpc', { data: { result: false } }]])
  let code = ''
  try { await odoo.connector.verify(ctxOf(http, { url: 'https://a.odoo.com', database: 'a', username: 'u' }, { api_key: 'x' })) } catch (e) { code = e.code }
  eq(code, 'auth_failed')
  code = ''
  try { await odoo.connector.verify(ctxOf(http, { url: 'http://a.odoo.com', database: 'a', username: 'u' }, { api_key: 'x' })) } catch (e) { code = e.code }
  eq(code, 'invalid_settings')
})

// ── HubSpot ───────────────────────────────────────────────────────────────
const hub = load('hubspot')
await test('hubspot paging', async () => {
  const { http, calls } = mockHttp([
    [(r, u) => u.includes('after=P2'), { data: { results: [{ id: '3', properties: { email: 'c@x.com' } }] } }],
    ['api.hubapi.com/crm/v3/objects/contacts', { data: { results: [{ id: '1', properties: { firstname: 'Ali', lastname: 'K', mobilephone: '+90 532 111 22 33' } }, { id: '2', properties: { phone: '00971501112222' } }], paging: { next: { after: 'P2' } } } }],
  ])
  const p1 = await hub.listHubspotContacts(http, 'TKN', null)
  eq(p1.items.map(i => i.phone), ['905321112233', '971501112222']); eq(p1.items[0].name, 'Ali K'); eq(p1.next, 'P2')
  const p2 = await hub.listHubspotContacts(http, 'TKN', p1.next)
  eq(p2.next, null); eq(p2.items[0].name, 'c@x.com')
  eq(calls[0].headers.Authorization, 'Bearer TKN'); ok(calls[0].query.properties.includes('mobilephone'))
})
await test('hubspot verify 401', async () => {
  const { http } = mockHttp([['hubapi', { status: 401, data: { message: 'bad' } }]])
  let code = ''
  try { await hub.verifyHubspot(http, 'x') } catch (e) { code = e.code }
  eq(code, 'auth_failed')
})

if (failures.length) {
  console.error(failures.join('\n\n'))
  console.error(`\n${failures.length} failed, ${passed} passed`)
  process.exit(1)
}
console.log(`ok ${passed} tests`)
