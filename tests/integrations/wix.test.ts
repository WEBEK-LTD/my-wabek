// Wix: texts, the number messages go out from, waiting while it is down, the
// Automations endpoint, plans bought on Wix, and moving a store to another account.
import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { Readable } from 'node:stream'
import { generateKeyPair, exportSPKI, SignJWT } from 'jose'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'
import { renderWixTemplate, buildWixMessage, wixMessageKind, WIX_EVENTS } from '@/lib/wix-events'
import { MESSAGE_KINDS } from '@/lib/wa-message-kinds'

const USER = '11111111-1111-4111-8111-111111111111'
const OTHER = '22222222-2222-4222-8222-222222222222'
const SITE = 'site-1'
const OWNER_ID = 'wix-owner'
const HOUR = 3600_000
const tables: Record<string, Row[]> = {}
let db: FakeDb
let notify: typeof import('@/lib/wix-notify')
let auth: typeof import('@/lib/wix-auth')
let admin: import('@/lib/wix-notify').Db
let privateKey: CryptoKey
let sent: Array<{ to: string; text: string; kind?: string; from: string }> = []
let sendError: Row | null = null
let failures: Row[] = []
let told: Row[] = []

const number = (n: number, over: Row = {}): Row => ({ id: `n${n}`, user_id: USER, status: 'connected', is_default: n === 1, provider: 'cloud_api', connection_type: 'cloud_api', instance_type: 'cloud_api', phone_number_id: String(n), access_token: 't', phone_number: `+96650000000${n}`, created_at: `2026-01-0${n}`, ...over })
const message = (id: string, over: Row = {}) => ({ event: 'order_placed', entity: id, dedupeKey: `${id}_order_placed`, to: '966501234567', text: `Order ${id}`, ...over })
const notices = () => tables.wix_notices
/** Time passes for what waits. */
const later = () => { for (const r of notices()) if (r.next_try_at) r.next_try_at = new Date(Date.now() - 1000).toISOString() }

async function call(handler: any, p: { method?: string; query?: Row; body?: any; headers?: Row; raw?: string }) {
  const out: { status: number; body: any } = { status: 200, body: null }
  const req: any = p.raw !== undefined ? Readable.from([Buffer.from(p.raw)]) : {}
  Object.assign(req, { method: p.method || 'POST', query: p.query || {}, headers: p.headers || {}, socket: { remoteAddress: '203.0.113.1' }, url: '/api/x', cookies: {} })
  if (p.raw === undefined) req.body = p.body
  const res: any = { status(s: number) { out.status = s; return res }, json(b: unknown) { out.body = b; return res }, end() { return res }, setHeader() { return res }, getHeader() { return undefined } }
  await handler(req, res)
  return out
}
const jwt = (payload: Row) => new SignJWT(payload).setProtectedHeader({ alg: 'RS256' }).sign(privateKey)
const instance = (uid = OWNER_ID) => {
  const payload = Buffer.from(JSON.stringify({ instanceId: SITE, uid, siteOwnerId: OWNER_ID, signDate: new Date().toISOString() })).toString('base64url')
  return `${createHmac('sha256', 'wix-secret').update(payload).digest('base64url')}.${payload}`
}

before(async () => {
  db = await startFakeDb(tables, { or: true, unique: { wix_notices: ['user_id', 'dedupe_key'], system_settings: ['key'], wix_user_links: ['user_id', 'wix_instance_id'] } })
  const pair = await generateKeyPair('RS256')
  privateKey = pair.privateKey as CryptoKey
  Object.assign(process.env, {
    NEXT_PUBLIC_SUPABASE_URL: db.url, SUPABASE_SERVICE_ROLE_KEY: 'k', JWT_SECRET: 'test-secret-test-secret-test-secret',
    WIX_APP_SECRET: 'wix-secret', WIX_PUBLIC_KEY: await exportSPKI(pair.publicKey), NEXT_PUBLIC_APP_URL: 'https://app.test',
  })
  const smart = await import('@/lib/wa-smart-send')
  const send = async (p: { to: string; text: string; instanceId: string; messageKind?: { kind: string } }) => {
    if (sendError) return { messageId: null, ...sendError }
    sent.push({ to: p.to, text: p.text, kind: p.messageKind?.kind, from: p.instanceId })
    return { messageId: 'wamid.1' }
  }
  Object.defineProperty(smart, 'smartSend', { value: send })
  Object.defineProperty(smart, 'smartSendWAWeb', { value: send })
  Object.defineProperty(await import('@/lib/message-logs/record'), 'logSendFailure', { value: async (r: Row) => { failures.push(r) } })
  Object.defineProperty(await import('@/lib/crm-automation/notify'), 'notifyPerson', { value: async (r: Row) => { told.push(r) } })
  Object.defineProperty(await import('@/lib/api-key-auth'), 'authenticateApiKey', { value: async () => ({ userId: USER }) })
  notify = await import('@/lib/wix-notify')
  auth = await import('@/lib/wix-auth')
  admin = (await import('@/lib/supabase')).supabaseAdmin()
})
after(() => db.close())
beforeEach(() => {
  for (const k of Object.keys(tables)) delete tables[k]
  Object.assign(tables, {
    users: [{ id: USER, email: 'a@wix.waabek.com', plan_id: 'free', language: 'en', timezone: 'Asia/Riyadh', phone: '+966555000111', contact_email: null }, { id: OTHER, email: 'shop@example.com', plan_id: 'pro', language: 'en' }],
    plans: [{ id: 'free', name: 'Free', code: 'free', price_monthly: 0 }, { id: 'pro', name: 'Pro', code: 'pro', price_monthly: 49 }],
    whatsapp_instances: [number(1)], wix_notices: [], system_settings: [], contacts: [], team_members: [], subscriptions: [], api_keys: [], integration_connections: [], abandoned_carts: [], platform_settings: [],
    wix_user_links: [{ id: 'l1', user_id: USER, wix_instance_id: SITE, connected_at: '2026-01-01', linked_by: USER, api_key_id: null }],
    wix_installations: [{ wix_instance_id: SITE, site_name: 'Rose shop', owner_id: USER, status: 'active' }],
  })
  sent = []; sendError = null; failures = []; told = []
})

test('a text never shows the customer a raw variable, and a value is not read as a pattern', () => {
  assert.equal(renderWixTemplate('Hi {{ customer_name }}, pay {{total}} {{oops}}!', { customer_name: 'Mona', total: '$& $1' }), 'Hi Mona, pay $& $1 !')
  assert.equal(renderWixTemplate('Hi {{first_name}}: {{cart_url}}', { customer_name: 'Mona', checkout_url: 'https://x.test/c' }), 'Hi Mona: https://x.test/c')
  assert.doesNotMatch(buildWixMessage('order_placed', 'en', { customer_name: 'Mona' }, {}) || '', /#|\{\{/)
  for (const e of WIX_EVENTS) for (const lang of ['ar', 'en'] as const) assert.doesNotMatch(buildWixMessage(e.key, lang, {}, {}) || '', /\{\{/, e.key)
})

test('every Wix event has its template of the official number, with as many values as the template takes', () => {
  for (const e of WIX_EVENTS) for (const lang of ['ar', 'en'] as const) {
    const m = wixMessageKind(e.key, lang, { customer_name: 'Mona', order_id: '7' })
    assert.ok(m, e.key)
    assert.equal(m.params.length, MESSAGE_KINDS[m.kind].params.length, e.key)
  }
})

test('messages go out from the main number only', () => {
  assert.equal(notify.pickSender([number(1), number(2)])?.id, 'n1')
  assert.equal(notify.pickSender([number(1, { status: 'disconnected' }), number(2)]), null)
  assert.equal(notify.pickSender([number(1, { status: 'disconnected', is_default: false }), number(2)])?.id, 'n2')
})

test('one message per event, also when Wix delivers it twice at once', async () => {
  tables.contacts.push({ id: 'c1', user_id: USER, phone: '+966501234567' })
  const r = await Promise.all([notify.deliverWix(admin, USER, message('1')), notify.deliverWix(admin, USER, message('1'))])
  assert.deepEqual(r.map(x => x.status).sort(), ['duplicate', 'sent'])
  assert.equal(sent.length, 1)
  assert.equal(notices()[0].payload, null)
})

test('while the number is down orders wait, the owner is told once, and the newest news goes out when it is back', async () => {
  tables.whatsapp_instances[0].status = 'disconnected'
  assert.equal((await notify.deliverWix(admin, USER, message('1'))).status, 'waiting')
  notices()[0].created_at = '2026-01-01T00:00:00Z'
  assert.equal((await notify.deliverWix(admin, USER, message('1', { event: 'order_shipped', dedupeKey: '1_order_shipped', text: 'Shipped' }))).status, 'waiting')
  assert.equal((await notify.deliverWix(admin, USER, message('2', { event: 'abandoned_cart', dedupeKey: '2_abandoned_cart' }))).status, 'failed')
  assert.equal(told.length, 1)
  assert.equal(failures.length, 1)
  assert.deepEqual(await notify.wixSendState(admin, USER).then(s => [s.state, s.waiting]), ['offline', 2])

  later()
  assert.equal(await notify.runWixQueue(admin), 0)
  tables.whatsapp_instances[0].status = 'connected'
  later()
  assert.equal(await notify.runWixQueue(admin), 1)
  assert.deepEqual(sent.map(s => s.text), ['Shipped'])
  assert.deepEqual(notices().map(n => n.status).sort(), ['failed', 'failed', 'sent'])
  assert.ok(notices().every(n => n.to_phone === null && n.payload === null))
})

test('what waited too long is not sent, and a booking not after it began', async () => {
  tables.whatsapp_instances[0].status = 'disconnected'
  const starts = new Date(Date.now() + HOUR).toISOString()
  await notify.deliverWix(admin, USER, message('b1', { event: 'booking_confirmed', startsAt: starts }))
  assert.equal(notices()[0].expires_at, starts)
  assert.equal((await notify.deliverWix(admin, USER, message('b2', { event: 'booking_confirmed', dedupeKey: 'b2', startsAt: new Date(Date.now() - HOUR).toISOString() }))).status, 'failed')
  notices()[0].expires_at = new Date(Date.now() - 1000).toISOString()
  tables.whatsapp_instances[0].status = 'connected'
  later()
  assert.equal(await notify.runWixQueue(admin), 0)
  assert.equal(sent.length, 0)
  assert.equal(failures.length, 2)
})

test('a passing error is tried again and ends after the third time; a final one ends at once', async () => {
  sendError = { error: 'Service temporarily unavailable', errorCode: '2' }
  assert.equal((await notify.deliverWix(admin, USER, message('1'))).status, 'waiting')
  for (let i = 0; i < 3; i++) { later(); await notify.runWixQueue(admin) }
  assert.equal(notices()[0].status, 'failed')
  assert.equal(failures.length, 1)
  sendError = { error: 'outside_window', errorCode: 'outside_window' }
  assert.equal((await notify.deliverWix(admin, USER, message('2'))).status, 'failed')
})

test('Wix Automations: the saved texts, the switches, local phones, and 202 while it waits', async () => {
  const hook = (await import('@/pages/api/webhooks/wix')).default
  // An old import stored the objects as text.
  tables.system_settings.push(
    { key: `wix_templates_${USER}`, value: JSON.stringify({ new_member: 'Welcome {{first_name}} to {{site_name}}' }) },
    { key: `wix_notify_enabled_${USER}`, value: { form_submitted: false } })
  assert.equal((await call(hook, { body: { event: 'new_member', customer_phone: '0501234567', customer_name: 'Mona Ali', site_name: 'Rose shop' } })).status, 200)
  assert.deepEqual(sent[0], { to: '966501234567', text: 'Welcome Mona to Rose shop', kind: 'wix_member', from: 'n1' })
  assert.match((await call(hook, { body: { event: 'form_submitted', phone: '966501234567' } })).body.skipped, /turned off/)
  assert.match((await call(hook, { body: { event: 'nothing', phone: '966501234567' } })).body.skipped, /not recognized/)
  assert.equal(sent.length, 1)
  tables.whatsapp_instances[0].status = 'disconnected'
  assert.equal((await call(hook, { body: { event: 'order_delivered', phone: '966501234567', order_id: '5' } })).status, 202)
  assert.equal((await call(hook, { body: { event: 'abandoned_cart', phone: '966501234567' } })).body.code, 'no_instance')
})

test('installing the app again or cancelling on Wix leaves a plan that was not bought there', async () => {
  const billing = (await import('@/pages/api/wix/billing')).default
  const event = async (name: string, data: Row = {}) => call(billing, { query: { event: name }, raw: await jwt({ data: JSON.stringify({ instanceId: SITE, data: JSON.stringify(data) }) }) })
  tables.users[0].plan_id = 'pro'
  assert.equal((await event('app_installed')).status, 200)
  await event('plan_cancelled')
  assert.equal(tables.users[0].plan_id, 'pro')
  tables.users[0].plan_id = 'free'
  await event('plan_purchased', { vendorProductId: 'pro' })
  assert.equal(tables.users[0].plan_id, 'pro')
  await event('plan_cancelled')
  assert.equal(tables.users[0].plan_id, 'free')
  tables.users[0].plan_id = null
  await event('app_installed')
  assert.equal(tables.users[0].plan_id, 'free')
})

test('a store moves from the account Wix made to the one that confirms the code, once', async () => {
  const start = (await import('@/pages/api/wix/link-account')).default
  assert.equal((await call(start, { headers: { 'x-wix-instance': 'forged.e30' } })).status, 401)
  assert.equal((await call(start, { headers: { 'x-wix-instance': instance('a-collaborator') } })).body.code, 'wix_taken')
  // The account's address is the one the app gives the site's owner.
  tables.users[0].email = auth.wixAccountEmail(auth.verifyWixInstance(instance())!)
  const { status, body } = await call(start, { headers: { 'x-wix-instance': instance() } })
  assert.equal(status, 200)
  const code = new URL(body.url).searchParams.get('link')!
  assert.ok(!JSON.stringify(tables.system_settings).includes(code), 'only the hash is stored')
  assert.equal((await auth.readWixLinkCode(code, false))?.siteName, 'Rose shop')
  const store = await auth.readWixLinkCode(code, true)
  assert.equal(await auth.linkWixInstance(OTHER, store!.instanceId, { linkedBy: OTHER, from: store!.from }), 'linked')
  assert.deepEqual(tables.wix_user_links.map(l => l.user_id), [OTHER])
  assert.equal(await auth.readWixLinkCode(code, true), null)
  // Now it belongs to a real account: nobody can start this again from Wix.
  assert.equal((await call(start, { headers: { 'x-wix-instance': instance() } })).body.code, 'wix_taken')
  assert.equal(await auth.linkWixInstance(USER, SITE, {}), 'taken')
})
