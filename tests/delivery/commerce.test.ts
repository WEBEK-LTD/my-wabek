// Price lists, order counters, sales reports and the hourly commerce job
// against the stand-in database. Run: node scripts/run-ts-tests.mjs tests/delivery
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'

process.env.JWT_SECRET = 'commerce-test-secret-0123456789abcdef'
const OWNER = '11111111-1111-4111-8111-111111111111'
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const tables: Record<string, Row[]> = {
  users: [{ id: OWNER, email: 'shop@example.com', role: 'user', is_active: true, sub_account_of: null, token_version: 0, plan_id: 'biz', timezone: 'Africa/Cairo' }],
  plans: [{ id: 'biz', name: 'Business', allow_commerce: true, allow_price_lists: true }],
  team_members: [], sub_accounts: [], contacts: [],
  commerce_settings: [], commerce_products: [], commerce_price_lists: [], commerce_price_list_items: [], commerce_customer_price_lists: [],
}
let db: FakeDb
let token = ''

before(async () => {
  db = await startFakeDb(tables)
  const { createClient } = await import('@supabase/supabase-js')
  Object.defineProperty(await import('../../lib/supabase'), 'supabaseAdmin', { value: () => createClient(db.url, 'service-role-test') })
  token = await (await import('../../lib/auth')).signToken({ userId: OWNER, email: 'shop@example.com', role: 'user', tv: 0 } as never)
})
after(async () => { await db.close() })

async function call(route: string, method: string, query: Record<string, string> = {}, body: unknown = undefined) {
  const res = { statusCode: 200, body: null as any, status(s: number) { this.statusCode = s; return this }, json(b: unknown) { this.body = b; return this }, setHeader() { return this }, getHeader() { return undefined } }
  const handler = (await import(`../../pages/api/commerce/${route}`)).default
  await handler({ method, query, body, url: `/api/commerce/${route}`, headers: { authorization: `Bearer ${token}` }, cookies: {}, socket: {} }, res)
  return res
}

// ── Price lists ──────────────────────────────────────────────────────────────
const LIST = uuid(900)
const prices = (listId = LIST) => Object.fromEntries((tables.commerce_price_list_items).filter(i => i.price_list_id === listId).map(i => [i.product_id, i.price]))
function seedList(n: number) {
  tables.commerce_products = Array.from({ length: n + 1 }, (_, i) => ({ id: uuid(i), user_id: OWNER, name: `P${i}`, price: 10, currency: 'EGP' }))
  tables.commerce_price_lists = [{ id: LIST, user_id: OWNER, name: 'Wholesale', customer_type: 'wholesale', discount_pct: 10, min_quantity: 1, is_active: true, created_at: '2026-01-01T00:00:00Z' }]
  tables.commerce_price_list_items = Array.from({ length: n }, (_, i) => ({ id: randomUUID(), user_id: OWNER, price_list_id: LIST, product_id: uuid(i), price: 5 }))
}

test('saving a price list only touches the fixed prices it names', async () => {
  seedList(150)
  // Renamed only, prices never loaded.
  assert.equal((await call('price-lists/[id]', 'PUT', { id: LIST }, { name: 'Shops' })).statusCode, 200)
  assert.equal(tables.commerce_price_lists[0].name, 'Shops')
  assert.equal(Object.keys(prices()).length, 150)
  // One changed, one added, one removed.
  const r = await call('price-lists/[id]', 'PUT', { id: LIST }, { items: [{ product_id: uuid(0), price: 7.5 }, { product_id: uuid(150), price: 0 }], removed_items: [uuid(1)] })
  assert.equal(r.statusCode, 200)
  assert.equal(r.body.items.length, 150)
  assert.deepEqual([prices()[uuid(0)], prices()[uuid(150)], prices()[uuid(1)], prices()[uuid(2)]], [7.5, 0, undefined, 5])
})

test('a fixed price without an amount is refused and nothing is saved', async () => {
  seedList(2)
  for (const price of ['', null, undefined, 'abc', -1]) {
    const r = await call('price-lists/[id]', 'PUT', { id: LIST }, { name: 'X', items: [{ product_id: uuid(0), price }], removed_items: [uuid(1)] })
    assert.equal(r.statusCode, 400, String(price))
  }
  assert.equal(tables.commerce_price_lists[0].name, 'Wholesale')
  assert.deepEqual(prices(), { [uuid(0)]: 5, [uuid(1)]: 5 })
})

test('a new price list is created together with its fixed prices', async () => {
  seedList(1)
  tables.commerce_products.push({ id: uuid(77), user_id: 'someone-else', name: 'Not ours', price: 1, currency: 'EGP' })
  const r = await call('price-lists/index', 'POST', {}, { name: 'VIP', items: [{ product_id: uuid(0), price: '3' }, { product_id: uuid(77), price: 1 }] })
  assert.equal(r.statusCode, 201)
  assert.deepEqual(prices(r.body.price_list.id), { [uuid(0)]: 3 })
  const list = await call('price-lists/index', 'GET')
  assert.deepEqual(list.body.price_lists.map((l: Row) => [l.name, l.items]), [['Wholesale', 1], ['VIP', 1]])
})
