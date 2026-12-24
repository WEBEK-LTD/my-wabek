// Reseller page: a failed read is an error (never an empty account that the next save
// overwrites), one plan per platform plan, only discounts that are really given.
import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import { startFakeDb, type FakeDb } from '../governance/fake-postgrest'

const R = 'aaaaaaaa-0000-4000-8000-000000000001', PRO = 'aaaaaaaa-0000-4000-8000-0000000000b1', LINK = 'aaaaaaaa-0000-4000-8000-0000000000c1'
const down = new Set<string>()
let fake: FakeDb
let token = ''

before(async () => {
  fake = await startFakeDb({
    users: [{ id: R, email: 'a@x.test', name: 'Agency', role: 'user', is_active: true, token_version: 0, plan_id: 'biz' }],
    plans: [{ id: PRO, name: 'Pro', is_active: true, price_monthly: 10, price_yearly: 100 }, { id: 'biz', name: 'Business', is_active: true, allow_reseller: true }],
    subscriptions: [], team_members: [], activity_logs: [], system_settings: [], reseller_plans: [], reseller_payouts: [], notifications: [],
    reseller_profiles: [{ id: 'p1', user_id: R, is_approved: true, approval_status: 'approved', payment_method: 'platform', balance_pending: 50, payout_details: 'IBAN-1' }],
    reseller_invites: [{ id: LINK, code: 'SPRING', reseller_id: R, discount_pct: 30, is_active: true, use_count: 1 }],
    reseller_referrals: [
      { id: 'f1', reseller_id: R, invite_code: 'SPRING', referred_user_id: 'c1', discount_pct: null, status: 'active' },
      { id: 'f2', reseller_id: R, invite_code: 'SPRING', referred_user_id: 'c2', discount_pct: 10, status: 'active' },
    ],
  }, { down, unique: { reseller_plans: ['reseller_id', 'base_plan_id'] } })
  process.env.NEXT_PUBLIC_SUPABASE_URL = fake.url
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'k'
  process.env.JWT_SECRET = 'x'.repeat(40)
  const { signToken } = await import('../../lib/auth')
  token = await signToken({ userId: R, email: 'a@x.test', role: 'user' } as never)
})
after(() => fake.close())

async function call(path: string, method: string, body: unknown = {}, query: Record<string, string> = {}): Promise<{ status: number; body: any }> {
  const { default: handler } = await import(`../../pages/api/reseller/${path}`)
  return new Promise((resolve, reject) => {
    let status = 200
    const res: Record<string, unknown> = {
      setHeader: () => res, getHeader: () => undefined, status: (s: number) => { status = s; return res },
      json: (b: unknown) => { resolve({ status, body: b }); return res }, end: () => { resolve({ status, body: null }); return res },
    }
    Promise.resolve(handler({ method, body, query, headers: { authorization: `Bearer ${token}` }, cookies: {}, socket: { remoteAddress: '10.0.0.9' }, url: `/api/reseller/${path}` }, res)).catch(reject)
  })
}

test('the profile cannot be read: an error, and saving changes nothing', async () => {
  down.add('reseller_profiles')
  assert.equal((await call('profile', 'GET')).status, 500)
  assert.equal((await call('profile', 'PUT', { payment_method: 'platform' })).status, 500)
  down.clear()
  assert.equal(fake.tables.reseller_profiles.length, 1)
  assert.equal(fake.tables.reseller_profiles[0].payout_details, 'IBAN-1')
  assert.equal(fake.tables.reseller_profiles[0].is_approved, true)
  assert.equal((await call('profile', 'GET')).body.referrals_total, 2)
})

test('a second plan on the same platform plan is refused, the first one stays', async () => {
  const first = await call('plans', 'POST', { base_plan_id: PRO, custom_name: 'Gold', custom_price_monthly: 50 })
  assert.ok(first.status < 300, JSON.stringify(first.body))
  const second = await call('plans', 'POST', { base_plan_id: PRO, custom_name: 'Silver', custom_price_monthly: 60 })
  assert.deepEqual([second.status, second.body.code], [409, 'plan_base_taken'])
  assert.deepEqual(fake.tables.reseller_plans.map(p => p.custom_name), ['Gold'])
})

test('a discount needs an own Stripe account', async () => {
  const r = await call('invites', 'POST', { label: 'x', discount_pct: 20 })
  assert.deepEqual([r.status, r.body.code], [400, 'discount_needs_own_stripe'])
  assert.equal((await call('invites', 'GET')).body.can_discount, false)
})

test('deleting a link keeps the discount of the customers who came with it', async () => {
  assert.equal((await call('invites/[id]', 'DELETE', {}, { id: LINK })).status, 200)
  assert.equal(fake.tables.reseller_invites.length, 0)
  assert.deepEqual(fake.tables.reseller_referrals.map(r => Number(r.discount_pct)), [30, 10])
})

test('payouts: never more than the balance, one at a time', async () => {
  const over = await call('payouts', 'POST', { amount: 60 })
  assert.deepEqual([over.body.code, over.body.max], ['payout_over_balance', '50.00'])
  assert.ok((await call('payouts', 'POST', { amount: 20 })).status < 300)
  assert.equal((await call('payouts', 'POST', { amount: 20 })).body.code, 'payout_open')
})
