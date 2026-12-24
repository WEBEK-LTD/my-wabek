// POST /api/v1/send: the messaging budget, templates without variables, the
// customer's chat, and codes that are never stored. GET /api/v1/contacts: the
// cursor keeps the database's time as it is.
import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'

const OWNER = '00000000-0000-4000-8000-000000000001'
const ID = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const messages: Row[] = []
const tables: Record<string, Row[]> = {
  users: [{ id: OWNER, role: 'user', is_active: true, plan_id: 'p', timezone: 'UTC' }], plans: [{ id: 'p', name: 'Pro', code: 'pro', max_messages_month: -1 }],
  whatsapp_instances: [{ id: 'n1', user_id: OWNER, status: 'connected', instance_type: 'cloud_api', is_default: true, phone_number_id: '1', access_token: 't', created_at: '2026-01-01' }],
  contacts: [{ id: ID(9), user_id: OWNER, phone: '+201000000001', created_at: '2026-01-01' }], messages, api_idempotency_keys: [], system_settings: [], sub_accounts: [], webhooks: [],
}
let db: FakeDb
let handler: (req: never, res: never) => Promise<unknown>
let capped = false
let meta: (p: Row) => unknown = () => ({ messages: [{ id: 'wamid.1' }] })
const sent: Row[] = []

before(async () => {
  db = await startFakeDb(tables, { or: true, unique: { api_idempotency_keys: ['user_id', 'key'] }, rpc: { rate_limit_hit: () => true } })
  process.env.NEXT_PUBLIC_SUPABASE_URL = db.url
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'k'
  const set = (m: object, name: string, value: unknown) => Object.defineProperty(m, name, { value, configurable: true })
  const auth = await import('../../lib/api-key-auth')
  set(auth, 'authenticateApiKey', async () => ({ userId: OWNER, keyId: 'key1', permissions: ['*'] }))
  set(auth, 'apiPlanAllowed', async () => true)
  set(auth, 'apiKeyHasPermission', () => true)
  set(await import('../../lib/number-health/server/costs'), 'budgetBlocks', async () => capped)
  set(await import('../../lib/whatsapp'), 'sendTemplateMessage', async (p: Row) => { sent.push(p); return meta(p) })
  set(await import('../../lib/otp-template'), 'sendOtpTemplate', async () => ({ sent: true, messageId: 'wamid.otp', attempts: [] }))
  handler = (await import('../../pages/api/v1/[action]')).default as never
})
after(() => db.close())
beforeEach(() => { messages.length = 0; sent.length = 0; tables.api_idempotency_keys = []; capped = false; meta = () => ({ messages: [{ id: 'wamid.1' }] }) })

async function call(method: string, action: string, body: Row = {}, headers: Row = {}, query: Row = {}) {
  const out = { status: 200, body: {} as Row }
  const h: Record<string, unknown> = {}
  const res = { setHeader: (k: string, v: unknown) => { h[k] = v }, getHeader: (k: string) => h[k], on: () => {}, once: () => {}, status(s: number) { out.status = s; return this }, json(b: Row) { out.body = b; return this }, end() { return this }, statusCode: 200, headersSent: false }
  await handler({ method, query: { action, ...query }, headers, body, socket: { remoteAddress: '203.0.113.1' }, cookies: {}, url: `/api/v1/${action}` } as never, res as never)
  return out
}
const metaError = (code: number, details = '') => () => { throw Object.assign(new Error('x'), { response: { status: 400, data: { error: { code, message: `(#${code}) failed`, error_data: { details } } } } }) }

test('the budget stops templates and frees the idempotency key; codes go out', async () => {
  capped = true
  const r = await call('POST', 'send', { to: '201000000001', message: 'Hi', template: 'closed' }, { 'idempotency-key': 'order-1042' })
  assert.deepEqual([r.status, r.body.code, sent.length, tables.api_idempotency_keys.length], [403, 'budget_cap', 0, 0])
  assert.equal((await call('POST', 'send', { to: '201000000001', message: 'Your code: 1234', code: '1234' })).status, 200)
})

test('a template without variables is sent as it is and shows in the customer’s chat', async () => {
  const r = await call('POST', 'send', { to: '00201000000001', message: 'We are closed', template: 'closed' })
  assert.equal(r.status, 200)
  assert.deepEqual(sent.map(s => s.components), [[]])
  assert.deepEqual([messages[0].contact_id, messages[0].content], [ID(9), 'We are closed'])
})

test('missing template values are named', async () => {
  meta = metaError(132000, 'body: number of localizable_params (0) does not match the expected number of params (3)')
  const r = await call('POST', 'send', { to: '201000000001', message: 'Hi', template: 'order_update' })
  assert.deepEqual([r.status, r.body.code, r.body.params_needed], [422, 'template_params', 3])
})

test('a verification code is not kept in the message', async () => {
  await call('POST', 'send', { to: '201000000001', message: 'Your code: 654321', type: 'otp' })
  assert.equal(messages.length, 1)
  assert.equal(JSON.stringify(messages).includes('654321'), false)
})

test('the contacts cursor passes the stored time on unchanged', async () => {
  const cursor = (t: string) => Buffer.from(JSON.stringify({ t, id: ID(9) })).toString('base64url')
  assert.equal((await call('GET', 'contacts', {}, {}, { cursor: cursor('2026-01-01T00:00:00.123456+00:00') })).status, 200)
  assert.equal((await call('GET', 'contacts', {}, {}, { cursor: cursor('2026-01-01T00:00:00.123Z') })).status, 200)
  for (const bad of ['2026', '2026-01-01T00:00:00Z,id.gt.0', 'x']) assert.equal((await call('GET', 'contacts', {}, {}, { cursor: cursor(bad) })).status, 400, bad)
})

test('outside the window without a template: the whole text or nothing', async () => {
  const r = await call('POST', 'send', { to: '201000000001', message: 'Your delivery is\ndelayed to Sunday' })
  assert.equal(r.status, 200)
  // The Arabic version of the template is tried first, with the Arabic word for a nameless customer.
  assert.deepEqual((sent[0].components as { parameters: Row[] }[])[0].parameters.map(p => p.text), ['عميلنا العزيز', 'Your delivery is delayed to Sunday'])
  sent.length = 0
  meta = metaError(132000, 'does not match the expected number of params (1)')
  const no = await call('POST', 'send', { to: '201000000001', message: 'Your delivery is delayed' })
  assert.deepEqual([no.status, no.body.code], [422, 'outside_window'])
  assert.ok(sent.every(s => JSON.stringify(s.components).includes('Your delivery is delayed')), 'never without the text')
  sent.length = 0
  const long = await call('POST', 'send', { to: '201000000001', message: 'x'.repeat(1025) })
  assert.deepEqual([long.status, long.body.code, sent.length], [422, 'outside_window', 0])
})

test('Idempotency-Key: refused when unusable, replayed for a day, free again afterwards', async () => {
  const go = (key: string) => call('POST', 'send', { to: '201000000001', message: 'Hi', template: 'closed' }, { 'idempotency-key': key })
  const short = await go('1042')
  assert.deepEqual([short.status, short.body.code, sent.length], [400, 'invalid_idempotency_key', 0])
  assert.equal((await go('daily-report-1')).status, 200)
  assert.equal((await go('daily-report-1')).body.idempotent_replay, true)
  assert.equal(sent.length, 1)
  tables.api_idempotency_keys[0].created_at = new Date(Date.now() - 25 * 3600_000).toISOString()
  const later = await go('daily-report-1')
  assert.deepEqual([later.status, later.body.idempotent_replay, sent.length], [200, undefined, 2])
  tables.api_idempotency_keys[0].response = null
  assert.equal((await go('daily-report-1')).body.code, 'idempotency_in_progress')
})

test('a contact is one person, however the number is written', async () => {
  const before = tables.contacts.length
  const same = await call('POST', 'contacts', { phone: '+20 100 000 0001', name: 'Mona' })
  assert.deepEqual([same.body.created, (same.body.contact as Row).id, (same.body.contact as Row).name, tables.contacts.length], [false, ID(9), 'Mona', before])
  const neu = await call('POST', 'contacts', { phone: '00966 50 123 4567' })
  assert.deepEqual([neu.body.created, (neu.body.contact as Row).phone], [true, '966501234567'])
  assert.equal((await call('POST', 'contacts', { phone: '12345' })).body.code, 'invalid_phone')
  assert.equal((await call('POST', 'contacts-opt-out', { phone: 'abc' })).body.code, 'invalid_phone')
  tables.contacts.splice(before)
})
