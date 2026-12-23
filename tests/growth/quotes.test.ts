// A quote: the customer only accepts what he has in front of him, the number
// goes on after the highest one, and the message goes into the right chat.
import '../governance/next-stub.mjs'
import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { NextApiHandler } from 'next'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'

const OWNER = randomUUID(), AHMED = randomUUID(), SARA = randomUUID(), DEAL = randomUUID()
const tables: Record<string, Row[]> = { plans: [{ id: 'pro', name: 'Pro', allow_quotes: true, allow_crm: true, max_quotes_month: -1, max_messages: -1 }] }
let db: FakeDb, token: string
const routes: Record<string, NextApiHandler> = {}
const quote = (i = 0) => tables.quotes[i]

before(async () => {
  db = await startFakeDb(tables, { unique: { quotes: ['user_id', 'number'] } })
  process.env.NEXT_PUBLIC_SUPABASE_URL = db.url
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test'
  process.env.JWT_SECRET = 'growth-test-secret-0123456789abcdef'
  token = await (await import('../../lib/auth')).signToken({ userId: OWNER, email: 'o@example.com', role: 'user', tv: 0 } as never)
  routes.list = (await import('../../pages/api/growth/quotes/index')).default
  routes.one = (await import('../../pages/api/growth/quotes/[id]/index')).default
  routes.page = (await import('../../pages/api/growth/public/quote/[token]/index')).default
  routes.settings = (await import('../../pages/api/growth/settings')).default
})
after(() => db.close())
beforeEach(() => {
  Object.assign(tables, {
    users: [{ id: OWNER, email: 'o@example.com', role: 'user', is_active: true, sub_account_of: null, token_version: 0, plan_id: 'pro', timezone: 'Asia/Riyadh' }],
    system_settings: [], user_subscriptions: [], growth_settings: [{ user_id: OWNER, settings: {} }], notifications: [], quotes: [], quote_views: [], rate_limits: [], white_label_settings: [],
    contacts: [{ id: AHMED, user_id: OWNER, phone: '966500000001', name: 'Ahmed', variables: null }, { id: SARA, user_id: OWNER, phone: '966500000002', name: 'Sara', variables: null }],
    crm_deals: [{ id: DEAL, user_id: OWNER, title: 'Office', currency: 'USD', status: 'open', value: 5 }], whatsapp_instances: [], crm_branches: [], commerce_orders: [], team_members: [],
  })
})

async function call(route: string, method: string, query: Record<string, string> = {}, body: unknown = {}) {
  const out = { status: 200, body: {} as any } // eslint-disable-line @typescript-eslint/no-explicit-any
  const res = { status(s: number) { out.status = s; return this }, json(b: unknown) { out.body = b; return this }, setHeader() {}, getHeader() {}, end() {} }
  await routes[route]({ method, headers: { authorization: `Bearer ${token}`, 'x-forwarded-for': `10.0.0.${Math.floor(Math.random() * 250)}` }, cookies: {}, socket: {}, url: `/${route}`, query, body } as never, res as never)
  return out
}
const items = [{ name: 'Design', qty: 1, unit_price: 1000 }]
const make = async (more: Row = {}) => {
  const r = await call('list', 'POST', {}, { customer_name: 'Ahmed', customer_phone: '966500000001', currency: 'SAR', items, ...more })
  assert.ok(r.status < 300, JSON.stringify(r.body))
  return tables.quotes.find(q => q.id === r.body.quote.id)!
}
const sent = (q: Row) => { const now = new Date().toISOString(); return Object.assign(q, { status: 'sent', sent_at: now, updated_at: now }) }

test('a price changed while the page was open is not accepted', async () => {
  const q = sent(await make())
  const page = { token: String(q.public_token) }
  const seen = (await call('page', 'GET', page)).body.version
  assert.match(seen, /^[0-9a-f]{16}$/)
  assert.equal((await call('one', 'PUT', { id: String(q.id) }, { items: [{ ...items[0], unit_price: 1500 }] })).status, 200)
  assert.deepEqual([q.total, q.status], [1500, 'sent'])
  const refused = await call('page', 'POST', page, { action: 'accept', name: 'Ahmed', version: seen })
  assert.deepEqual([refused.status, refused.body.code, q.status], [409, 'quote_changed', 'sent'])
  const now = (await call('page', 'GET', page)).body.version
  assert.notEqual(now, seen)
  assert.equal((await call('page', 'POST', page, { action: 'accept', name: 'Ahmed', version: now })).status, 200)
  assert.equal(q.status, 'accepted')
})

test('a page opened before this release: accepted unless the quote was changed since it was sent', async () => {
  const one = sent(await make()), two = sent(await make())
  assert.equal((await call('page', 'POST', { token: String(one.public_token) }, { action: 'accept', name: 'Ahmed' })).status, 200)
  two.sent_at = new Date(Date.now() - 60_000).toISOString()
  assert.equal((await call('page', 'POST', { token: String(two.public_token) }, { action: 'accept', name: 'Ahmed' })).body.code, 'quote_changed')
})

test('sending again and opening the page keep the version', async () => {
  const { quoteVersion } = await import('../../lib/growth/quotes')
  const q = await make()
  const before = quoteVersion(q as never)
  sent(q)
  await call('page', 'POST', { token: String(q.public_token) }, { action: 'view' })
  assert.equal(quoteVersion(q as never), before)
})

test('the number decides the contact', async () => {
  assert.equal((await make({ contact_id: AHMED })).contact_id, AHMED)
  assert.equal((await make({ contact_id: AHMED, customer_name: 'Sara', customer_phone: '+966 50 000 0002' })).contact_id, SARA)
  assert.equal((await make({ contact_id: AHMED, customer_phone: '966500000099' })).contact_id, null)
})

test('a counter that is behind goes on after the highest number', async () => {
  tables.quotes = [3, 7, 120].map(n => ({ id: randomUUID(), user_id: OWNER, number: `Q-${String(n).padStart(4, '0')}`, status: 'sent' }))
  tables.growth_settings[0].settings = { quotes: { next_number: 3 } }
  assert.equal((await make()).number, 'Q-0121')
  assert.equal((await make()).number, 'Q-0122')
  assert.equal((tables.growth_settings[0].settings as { quotes: Row }).quotes.next_number, 123)
  const used = await call('settings', 'PUT', {}, { quotes: { next_number: 7 } })
  assert.deepEqual([used.status, used.body.code, used.body.field], [400, 'number_used', 'quotes.next_number'])
  assert.equal((await call('settings', 'PUT', {}, { quotes: { next_number: 500 } })).status, 200)
})

test('what must be finished before a quote is saved', async () => {
  const refused = async (body: Row) => { const r = await call('list', 'POST', {}, { customer_phone: '966500000001', currency: 'SAR', items, ...body }); return [r.status, r.body.code, r.body.line] }
  assert.deepEqual(await refused({ items: [...items, { name: ' ', qty: 1, unit_price: 50 }] }), [400, 'item_no_name', 2])
  assert.deepEqual(await refused({ accept_action: 'win_deal' }), [400, 'deal_required', undefined])
  // An empty line is simply left out.
  assert.equal(((await make({ items: [...items, { name: '', qty: 1, unit_price: 0 }] })).items as Row[]).length, 1)
})

test('terms: the standard ones only when none were given', async () => {
  tables.growth_settings[0].settings = { quotes: { terms: { en: 'Half now' } } }
  assert.equal((await make({ language: 'en' })).terms, 'Half now')
  assert.equal((await make({ language: 'en', terms: '' })).terms || '', '')
})

test('a quote past its date is not sent', async () => {
  const { sendQuote } = await import('../../lib/growth/quotes')
  const q = await make({ valid_until: '2020-01-01' })
  assert.deepEqual(await sendQuote(q as never).then((r: { ok: boolean; code?: string }) => [r.ok, r.code]), [false, 'quote_expired'])
  assert.equal(quote().status, 'draft')
})
