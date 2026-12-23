// Loyalty and quotes on the server: every row of a list can be reached page by
// page while the figures cover all rows, and the words an account added for
// "balance" are answered like the built-in ones.
import '../governance/next-stub.mjs'
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { NextApiHandler } from 'next'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'

const OWNER = randomUUID(), OTHER = randomUUID(), CONTACT = randomUUID(), PHONE = '966500000120'
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const tables: Record<string, Row[]> = {
  plans: [{ id: 'pro', name: 'Pro', allow_loyalty: true, allow_quotes: true, max_messages: -1 }], system_settings: [], user_subscriptions: [], crm_branches: [],
  users: [{ id: OWNER, email: 'o@example.com', role: 'user', is_active: true, sub_account_of: null, token_version: 0, plan_id: 'pro', timezone: 'Asia/Riyadh' }],
  growth_settings: [{ user_id: OWNER, settings: { loyalty: { enabled: true, extra_keywords: ['Stars', 'نجومي'] }, messaging: { default_language: 'fr' } } }],
  contacts: [{ id: CONTACT, user_id: OWNER, phone: PHONE, name: 'Sara', variables: null }], messages: [],
  loyalty_accounts: [
    ...Array.from({ length: 1200 }, (_, i) => ({ id: id(i), user_id: OWNER, phone: String(966500000000 + i), name: null, points_balance: 10_000 + i })),
    { id: id(5000), user_id: OTHER, phone: '971500000000', name: null, points_balance: 99_999 },
  ],
  quotes: Array.from({ length: 1300 }, (_, i) => ({
    id: id(i), user_id: OWNER, number: `Q-${String(i + 1).padStart(4, '0')}`, status: i % 13 === 0 ? 'accepted' : 'sent', valid_until: null, view_count: 0, branch_id: null, created_by: OWNER,
    currency: i < 100 ? 'USD' : 'SAR', total: 10, created_at: new Date(Date.UTC(2026, 0, 1) + i * 3600_000).toISOString(),
  })),
}

let db: FakeDb
let token: string
let saveLoyalty: (loyalty: Row) => Promise<unknown>
let customerWrites: (text: string, from?: string) => Promise<{ handled: boolean; answer?: string }>
const routes: Record<string, NextApiHandler> = {}
const realFetch = globalThis.fetch

before(async () => {
  db = await startFakeDb(tables, { rpc: {
    loyalty_apply_points: a => {
      const row = tables.loyalty_accounts.find(x => x.id === a.p_account)!
      if (Number(row.points_balance) + Number(a.p_points) < 0) return null
      return (row.points_balance = Number(row.points_balance) + Number(a.p_points))
    },
  } })
  process.env.NEXT_PUBLIC_SUPABASE_URL = db.url
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test'
  process.env.JWT_SECRET = 'growth-test-secret-0123456789abcdef'
  process.env.WA_WEB_SERVER_URL = 'http://wa.invalid'
  process.env.WA_WEB_SERVER_SECRET = 'wa-test'
  const sent: string[] = []
  // Everything but the database is the WhatsApp server.
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    if (String(url).startsWith(db.url)) return realFetch(url, init)
    sent.push(JSON.parse(String(init?.body)).text)
    return new Response(JSON.stringify({ success: true, messageId: randomUUID() }), { headers: { 'Content-Type': 'application/json' } })
  }) as typeof fetch
  const auth = await import('../../lib/auth')
  token = await auth.signToken({ userId: OWNER, email: 'o@example.com', role: 'user', tv: 0 } as never)
  routes.members = (await import('../../pages/api/growth/loyalty/members/index')).default
  routes.quotes = (await import('../../pages/api/growth/quotes/index')).default
  const { handleGrowthInbound } = await import('../../lib/growth/inbound')
  const { saveSettings } = await import('../../lib/growth/settings')
  saveLoyalty = loyalty => saveSettings(OWNER, { loyalty })
  customerWrites = async (text, from = PHONE) => {
    sent.length = 0
    const handled = await handleGrowthInbound({ userId: OWNER, instance: { id: 'wa1', user_id: OWNER, instance_type: 'wa_web' }, from, text, contactId: CONTACT })
    return { handled, answer: sent[0] }
  }
})
after(() => { globalThis.fetch = realFetch; return db.close() })

async function get(route: string, query: Record<string, string> = {}) {
  const out = { status: 0, body: {} as any } // eslint-disable-line @typescript-eslint/no-explicit-any
  const res = { status(s: number) { out.status = s; return this }, json(b: unknown) { out.body = b; return this }, setHeader() {}, getHeader() {}, end() {} }
  await routes[route]({ method: 'GET', headers: { authorization: `Bearer ${token}` }, cookies: {}, socket: {}, url: '/', query } as never, res as never)
  assert.equal(out.status, 200, JSON.stringify(out.body))
  return out.body
}

test('loyalty members: page 24 of 24 has the customer with the fewest points', async () => {
  const last = await get('members', { page: '24', limit: '50' })
  assert.deepEqual([last.total, last.members.length, last.members[49].points_balance], [1200, 50, 10_000])
  assert.deepEqual((await get('members', { page: '25', limit: '50' })).members, [])
})

test('quotes: the oldest quote is on the last page, the figures cover all 1,300', async () => {
  const last = await get('quotes', { page: '26', limit: '50' })
  assert.deepEqual([last.total, last.quotes.length, last.quotes[49].number], [1300, 50, 'Q-0001'])
  assert.deepEqual([last.stats.total, last.stats.by_status], [1300, { accepted: 100, sent: 1200 }])
  assert.deepEqual(last.stats.by_currency, [{ currency: 'SAR', quotes: 1200, open_value: 11_080, accepted_value: 920 }, { currency: 'USD', quotes: 100, open_value: 920, accepted_value: 80 }])
})

test('without page and limit both lists answer the first 300 rows', async () => {
  assert.equal((await get('members')).members.length, 300)
  assert.equal((await get('quotes')).quotes.length, 300)
})

test('an own word gets the balance, in the language of the customer', async () => {
  const latin = await customerWrites('stars!'), arabic = await customerWrites('نُجومي'), builtIn = await customerWrites('solde')
  assert.match(String(latin.answer), /10120/)
  assert.equal(latin.answer, builtIn.answer) // French, not English
  assert.match(String(arabic.answer), /[\u0600-\u06FF].*10120/s)
  assert.deepEqual(await customerWrites('where are my stars'), { handled: false, answer: undefined })
})

test('other words and "off" count at once in the process that saved them', async () => {
  await saveLoyalty({ extra_keywords: ['gems'] })
  assert.equal((await customerWrites('stars')).handled, false)
  assert.equal((await customerWrites('Gems')).handled, true)
  await saveLoyalty({ keywords_enabled: false })
  assert.equal((await customerWrites('gems')).handled, false)
})

test('a hidden number (@lid) is left to the bots: it is not a phone', async () => {
  assert.deepEqual(await customerWrites('points', '123456789012345@lid'), { handled: false, answer: undefined })
})

test('the code could not be created: points come back and the text does not speak of too few points', async () => {
  const me = tables.loyalty_accounts.find(a => a.user_id === OWNER && a.phone === PHONE)!, had = me.points_balance
  tables.loyalty_rewards = [{ id: randomUUID(), user_id: OWNER, name: 'Gift', points_cost: 1, discount_type: 'percent', discount_value: 10, valid_days: 30, is_active: true, created_at: new Date().toISOString() }]
  me.points_balance = 5
  tables.loyalty_transactions = []
  delete tables.coupons
  await saveLoyalty({ keywords_enabled: true })
  const r = await customerWrites('redeem 1')
  assert.equal(r.handled, true)
  assert.match(String(r.answer), /points are still there|نقاطك كما هي/)
  assert.equal(tables.loyalty_accounts.find(a => a.phone === PHONE && a.user_id === OWNER)!.points_balance, 5)
  me.points_balance = had
})
