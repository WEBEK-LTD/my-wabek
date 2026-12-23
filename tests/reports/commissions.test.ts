// Commission statements and payouts through the API routes, against the
// in-memory PostgREST: a month can be paid in parts, a deal is paid once.
import '../governance/next-stub.mjs'
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { NextApiHandler } from 'next'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'
import { computeStatement, type CommissionPlan } from '../../lib/reports/core/commission'
import { periodBounds } from '../../lib/reports/core/goals'
import { localDay } from '../../lib/reports/core/dates'

const OWNER = randomUUID(), SARA = randomUUID(), OMAR = randomUUID()
const NOVEMBER = { from: '2026-11-01', to: '2026-11-30' }
const tables: Record<string, Row[]> = {
  plans: [{ id: 'biz', name: 'Business', allow_sales_goals: true, allow_sales_reports: true }],
  users: [
    { id: OWNER, email: 'owner@example.com', name: 'Owner', role: 'user', is_active: true, sub_account_of: null, token_version: 0, plan_id: 'biz', timezone: 'Asia/Riyadh' },
  ],
  team_members: [SARA, OMAR].map((id, i) => ({ id: randomUUID(), owner_id: OWNER, user_id: id, name: ['Sara', 'Omar'][i], email: null, role: 'agent', status: 'active' })),
  sales_goals: [], report_dashboards: [], report_subscriptions: [],
  report_settings: [], commerce_settings: [], system_settings: [], crm_deals: [], commission_payouts: [],
  commission_plans: [{ id: randomUUID(), user_id: OWNER, name: 'Tiers', kind: 'tiered', rules: { mode: 'marginal', tiers: [{ from: 0, rate: 2 }, { from: 10000, rate: 5 }] }, member_ids: [], is_active: true, created_at: '2026-01-01T00:00:00Z' }],
}

let db: FakeDb, token = ''
let statement: NextApiHandler, payouts: NextApiHandler

const deal = (member: string, id: string, closed_at: string, value: number) =>
  tables.crm_deals.push({ id, user_id: OWNER, owner_member_id: member, status: 'won', title: id, value, currency: 'USD', closed_at })

async function call(handler: NextApiHandler, method: string, input: Row) {
  const out = { status: 0, body: {} as Record<string, never> }
  const res = { status(s: number) { out.status = s; return this }, json(b: never) { out.body = b; return this }, setHeader() {}, getHeader() {}, end() {} }
  const req = { method, headers: { authorization: `Bearer ${token}` }, cookies: {}, socket: {}, url: '/api/reports/commissions', query: method === 'POST' ? {} : input, body: method === 'POST' ? input : undefined }
  await handler(req as never, res as never)
  return out as { status: number; body: any } // eslint-disable-line @typescript-eslint/no-explicit-any
}
const read = async (member_id: string, q: Row = NOVEMBER) => (await call(statement, 'GET', { member_id, ...q })).body
async function pay(member_id: string, amount?: number) {
  const r = await call(payouts, 'POST', { member_id, ...NOVEMBER, amount })
  for (const p of tables.commission_payouts) p.paid_at ??= new Date().toISOString() // the column's default
  return r
}

before(async () => {
  db = await startFakeDb(tables)
  process.env.NEXT_PUBLIC_SUPABASE_URL = db.url
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test'
  process.env.JWT_SECRET = 'reports-test-secret-0123456789abcdef'
  token = await (await import('../../lib/auth')).signToken({ userId: OWNER, email: 'owner@example.com', role: 'user', tv: 0 } as never)
  statement = (await import('../../pages/api/reports/commissions/statement')).default
  payouts = (await import('../../pages/api/reports/commissions/payouts')).default
})
after(() => db.close())

test('deals won after a payout are paid with the next one, nothing twice', async () => {
  deal(SARA, 'first', '2026-11-05T09:00:00Z', 10000)
  let s = await read(SARA)
  assert.deepEqual(s.statement.open, { count: 1, value: 10000, commission: 200 })
  assert.equal((await pay(SARA, 200)).body.payout.amount, 200)

  deal(SARA, 'second', '2026-11-20T09:00:00Z', 5000)
  s = await read(SARA)
  assert.equal(s.statement.total_value, 15000)
  assert.equal(s.statement.total_commission, 450) // 10,000 × 2% + 5,000 × 5%
  assert.deepEqual(s.statement.open, { count: 1, value: 5000, commission: 250 })
  assert.deepEqual(s.statement.lines.map((l: Row) => [l.id, l.commission, !!l.paid_at]), [['first', 200, true], ['second', 250, false]])

  assert.equal((await pay(SARA, 200)).body.code, 'statement_changed')
  assert.equal((await pay(SARA, 250)).status, 201)
  assert.deepEqual((tables.commission_payouts[1].lines as Row[]).map(l => l.id), ['second'])
  const again = await pay(SARA)
  assert.equal(again.status, 409); assert.equal(again.body.code, 'already_paid')
  s = await read(SARA)
  assert.deepEqual(s.payouts.map((p: Row) => p.amount), [200, 250])
  assert.equal(s.payout.amount, 450)
  assert.deepEqual(s.statement.open, { count: 0, value: 0, commission: 0 })
})

test('a payout of part of the month, and the numbers it was paid with, stay', async () => {
  deal(OMAR, 'early', '2026-11-03T09:00:00Z', 3000)
  deal(OMAR, 'late', '2026-11-28T09:00:00Z', 1000)
  // Paid for 1–10 November at another rate; the deal's value was corrected later.
  tables.commission_payouts.push({
    id: randomUUID(), user_id: OWNER, member_id: OMAR, period_start: '2026-11-01', period_end: '2026-11-10', amount: 500, currency: 'USD', note: null, paid_by: OWNER, paid_at: '2026-11-10T12:00:00Z',
    lines: [{ id: 'early', title: 'early', closed_at: '2026-11-03T09:00:00Z', value: 5000, commission: 500, detail: '10%' }],
  })
  const s = await read(OMAR)
  assert.equal(s.payouts.length, 1)
  assert.equal(s.statement.total_commission, 520)
  assert.deepEqual(s.statement.open, { count: 1, value: 1000, commission: 20 })
  // Won again in December after it was reopened: paid already, so not open there.
  tables.crm_deals.find(d => d.id === 'early')!.closed_at = '2026-12-02T09:00:00Z'
  const december = await read(OMAR, { from: '2026-12-01', to: '2026-12-31' })
  assert.equal(december.statement.open.count, 0)
  assert.equal(december.statement.paid_elsewhere, 1)
  assert.deepEqual(december.payouts, [])
})

test('"this month" is the whole calendar month of the account, not the days until today', async () => {
  const month = periodBounds('month', localDay(Date.now(), 'Asia/Riyadh'))
  for (const q of [{}, { preset: 'mtd' }]) assert.deepEqual((await read(SARA, q)).range, { from: month.start, to: month.end })
})

test('open deals of a tier plan never give back a part that was paid', () => {
  const plan: CommissionPlan = { id: 'p', name: 'P', kind: 'tiered', member_ids: [], is_active: true, rules: { mode: 'flat', tiers: [{ from: 0, rate: 1 }, { from: 10000, rate: 5 }] } }
  const open = (value: number, paid: number) => computeStatement(plan, [{ id: 'n', title: '', closed_at: null, value }], [{ id: 'o', title: '', closed_at: null, value: paid, commission: paid / 100, detail: '' }]).open.commission
  assert.equal(open(6000, 6000), 540) // 12,000 × 5% − 6,000 × 1%
  assert.equal(open(1000, 6000), 10)
  assert.equal(computeStatement({ ...plan, rules: { mode: 'flat', tiers: [{ from: 0, rate: 5 }, { from: 10000, rate: 1 }] } }, [{ id: 'n', title: '', closed_at: null, value: 6000 }], [{ id: 'o', title: '', closed_at: null, value: 6000, commission: 300, detail: '' }]).open.commission, 0)
})

test('somebody who left keeps their statement for the months they sold in', async () => {
  const LEFT = randomUUID(), STRANGER = randomUUID()
  tables.users.push({ id: LEFT, name: 'Lina', email: 'lina@example.com', is_active: true, sub_account_of: null }, { id: STRANGER, name: 'Stranger', email: 's@example.com', is_active: true, sub_account_of: null })
  deal(LEFT, 'last one', '2026-11-20T09:00:00Z', 1000)
  const names = (s: { members: { name: string; active: boolean }[] }) => s.members.filter(m => !m.active).map(m => m.name)
  assert.deepEqual(names(await read(OMAR)), ['Lina'])
  assert.deepEqual(names(await read(OMAR, { from: '2026-10-01', to: '2026-10-31' })), [])
  assert.deepEqual(names(await read(LEFT, { from: '2026-10-01', to: '2026-10-31' })), ['Lina'], 'the open one stays in the list')
  assert.equal((await pay(LEFT, 20)).status, 201)
  assert.equal((await call(statement, 'GET', { member_id: STRANGER, ...NOVEMBER })).status, 404)
  assert.equal((await pay(STRANGER)).status, 400)
})
