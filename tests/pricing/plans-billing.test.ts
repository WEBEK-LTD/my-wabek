// How plan limits are read, what a gift code does to the plan one has, the
// daily end of plans, limits on quick replies / segments / links, sub-accounts
// under their owner's plan, and the custom-domain check.
// Run: node scripts/run-ts-tests.mjs tests/pricing
import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import type { NextApiRequest, NextApiResponse } from 'next'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'
import { planLimitValue, resolvePlanLimits, subAccountLimitValue } from '../../lib/plan-limits'
import { giftOutcome } from '../../lib/billing/gift'
import { hexColor } from '../../lib/hex-color'
import { cellFor } from '../../lib/pricing/compare'

const DAY = 86_400_000
const at = (d: number) => new Date(Date.now() + d * DAY).toISOString()
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const FREE = id(1), PRO = id(2), STARTER = id(3)
const tables: Record<string, Row[]> = {}
const down = new Set<string>()
let db: FakeDb

before(async () => {
  db = await startFakeDb(tables, { or: true, down } as never)
  process.env.NEXT_PUBLIC_SUPABASE_URL = db.url
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'k'
  process.env.JWT_SECRET = 'plans-test-secret-0123456789abcdef'
  process.env.CRON_SECRET = 'cron-secret-for-tests-0123456789'
})
after(() => db.close())

let next = 100
beforeEach(() => {
  down.clear()
  Object.assign(tables, {
    plans: [
      { id: FREE, name: 'Free', code: 'free', is_active: true, sort_order: 0, price_monthly: 0, max_quick_replies: 2, max_segments: 1, max_links: 1, allow_ai: false, allow_automation: true, max_ai_replies: 0, allow_sub_accounts: false },
      { id: PRO, name: 'Pro', code: 'pro', is_active: true, sort_order: 2, price_monthly: 79, max_quick_replies: -1, max_segments: 5, max_links: 0, allow_ai: true, max_ai_replies: 500, allow_sub_accounts: true, max_sub_accounts: 5 },
      { id: STARTER, name: 'Starter', code: 'starter', is_active: true, sort_order: 1, price_monthly: 29, max_quick_replies: 5, max_segments: 5, max_links: 5, allow_sub_accounts: false },
    ],
    users: [], subscriptions: [], sub_accounts: [], team_members: [], auth_sessions: [], governance_settings: [], platform_trials: [], notifications: [], audit_logs: [], api_logs: [],
    quick_replies: [], contact_segments: [], tracked_links: [], contacts: [], messages: [], gift_invites: [], system_settings: [], ai_settings: [], reseller_profiles: [], rate_limits: [], instances: [], whatsapp_instances: [], campaigns: [], chatbot_flows: [],
  })
})
/** A new account each time: plans and sub-account links are cached per account for a short while. */
const account = (over: Row = {}) => {
  const u: Row = { id: id(next++), email: `u${next}@example.test`, name: 'A', role: 'user', is_active: true, token_version: 0, plan_id: null, plan_expires_at: null, trial_ends_at: null, referred_by: null, ...over }
  tables.users.push(u)
  return u
}
async function call(path: string, user: Row | null, p: { method?: string; query?: Row; body?: Row; headers?: Record<string, string> } = {}) {
  const { signToken } = await import('../../lib/auth')
  const auth: Record<string, string> = user ? { authorization: `Bearer ${await signToken({ userId: user.id, email: user.email, role: user.role, tv: 0 } as never)}` } : {}
  const handler = (await import(`../../pages/api/${path}`)).default
  const out: { status: number; body: any } = { status: 200, body: null } // eslint-disable-line @typescript-eslint/no-explicit-any
  const res = { status(s: number) { out.status = s; return res }, json(b: unknown) { out.body = b; return res }, end() { return res }, setHeader() { return res }, getHeader() { return undefined } }
  await handler({ method: p.method || 'POST', query: p.query || {}, body: p.body, headers: { ...auth, ...p.headers }, cookies: {}, socket: { remoteAddress: `203.0.113.${next % 250}` }, url: `/api/${path}` } as unknown as NextApiRequest, res as unknown as NextApiResponse)
  return out
}

test('limits: 0 follows PLAN_LIMIT_ZERO everywhere, the pricing cells included', () => {
  const plan = { max_links: 0, max_contacts: '500', max_segments: null, max_ai_replies: 0, allow_sub_accounts: true, max_sub_accounts: 0 }
  assert.deepEqual([planLimitValue(plan, 'max_links'), planLimitValue(plan, 'max_contacts'), planLimitValue(plan, 'max_segments'), planLimitValue({ x: 'abc' }, 'x')], [-1, 500, -1, -1])
  assert.deepEqual(resolvePlanLimits(plan), { max_links: -1, max_contacts: 500, max_segments: null, max_ai_replies: 0, allow_sub_accounts: true, max_sub_accounts: -1 })
  assert.equal(subAccountLimitValue({ allow_sub_accounts: false, max_sub_accounts: 9 }), 0)
  const cell = (n: number) => cellFor(resolvePlanLimits({ max_campaigns: n }) as never, { key: 'campaigns', limit: 'max_campaigns' } as never)
  const unlimited = JSON.stringify(cell(-1))
  assert.equal(JSON.stringify(cell(0)), unlimited)
  process.env.PLAN_LIMIT_ZERO = 'none'
  try {
    assert.equal(planLimitValue(plan, 'max_links'), 0)
    assert.notEqual(JSON.stringify(cell(0)), unlimited)
  } finally { delete process.env.PLAN_LIMIT_ZERO }
})

test('gift outcome: never shortens or silently ends what one has', () => {
  const now = Date.parse('2026-12-01T00:00:00Z'), gift = { plan_id: PRO, days: 30 }
  const mine = (over: Row) => ({ id: PRO, name: 'Pro', free: false, expires_at: null, ...over }) as never
  assert.deepEqual(giftOutcome(null, gift, now), { kind: 'start', until: '2026-12-31T00:00:00.000Z' })
  assert.equal(giftOutcome(mine({ id: FREE, free: true }), gift, now).kind, 'start')
  assert.equal(giftOutcome(mine({ id: STARTER, expires_at: '2026-11-01T00:00:00Z' }), gift, now).kind, 'start')
  assert.deepEqual(giftOutcome(mine({ expires_at: '2026-12-11T00:00:00Z' }), gift, now), { kind: 'extend', until: '2027-01-10T00:00:00.000Z' })
  assert.equal(giftOutcome(mine({}), gift, now).kind, 'permanent')
  assert.equal(giftOutcome(mine({ id: STARTER }), gift, now).kind, 'replace')
})

test('redeem: asks before replacing a plan, and a refused code stays unused', async () => {
  const gift = (code: string): Row => ({ id: `g-${code}`, code, plan_id: PRO, duration_days: 30, expires_at: null, is_used: false, used_by: null, used_at: null, plan: { id: PRO, name: 'Pro', is_active: true } })
  tables.gift_invites = [gift('G1'), gift('G2')]
  const u = account({ plan_id: STARTER, plan_expires_at: at(200) })
  const asked = await call('billing/redeem-gift', u, { body: { code: 'g1' } })
  assert.deepEqual([asked.status, asked.body.code, asked.body.current_plan, asked.body.plan], [409, 'gift_replaces_plan', 'Starter', 'Pro'])
  assert.equal(tables.gift_invites[0].is_used, false)
  assert.equal(tables.users[0].plan_id, STARTER)

  assert.equal((await call('billing/redeem-gift', u, { body: { code: 'g1', confirm: true } })).status, 200)
  assert.deepEqual([tables.gift_invites[0].is_used, tables.users[0].plan_id], [true, PRO])

  const forever = account({ plan_id: PRO })
  const refused = await call('billing/redeem-gift', forever, { body: { code: 'G2', confirm: true } })
  assert.deepEqual([refused.status, refused.body.code, tables.gift_invites[1].is_used], [409, 'gift_plan_permanent', false])

  down.add('plans')
  assert.equal((await call('billing/redeem-gift', forever, { body: { code: 'G2' } })).status, 500)
  assert.equal(tables.gift_invites[1].is_used, false)
})

test('redeem: a managed sub-account cannot, a suspended one or one without the owner\'s plan can', async () => {
  const boss = account({ plan_id: PRO }), managed = account(), off = account()
  const poor = account({ plan_id: STARTER }), orphan = account()
  tables.sub_accounts = [
    { id: 's1', owner_id: boss.id, user_id: managed.id, is_active: true },
    { id: 's2', owner_id: boss.id, user_id: off.id, is_active: false },
    { id: 's3', owner_id: poor.id, user_id: orphan.id, is_active: true },
  ]
  const code = async (u: Row) => (await call('billing/redeem-gift', u, { body: { code: 'NONE' } })).body.code
  assert.deepEqual([await code(managed), await code(off), await code(orphan)], ['sub_account_billing', 'gift_invalid', 'gift_invalid'])
})

test('quick replies: refused at the plan limit, admins are not limited, an unanswered count is an error', async () => {
  const u = account({ plan_id: FREE })
  tables.quick_replies = [{ id: 'q1', user_id: u.id, shortcut: '/a', message: 'a' }]
  const add = (who: Row, s: string) => call('quick-replies/index', who, { body: { shortcut: s, message: 'text', title: s } })
  assert.ok((await add(u, '/b')).status < 300)
  const full = await add(u, '/c')
  assert.deepEqual([full.status, full.body.code, full.body.limit], [403, 'PLAN_LIMIT', 2])
  assert.equal(tables.quick_replies.length, 2)
  const admin = account({ plan_id: FREE, role: 'admin' })
  tables.quick_replies.push({ id: 'x1', user_id: admin.id, shortcut: '/1' }, { id: 'x2', user_id: admin.id, shortcut: '/2' })
  assert.ok((await add(admin, '/3')).status < 300)
  down.add('quick_replies')
  assert.equal((await add(account({ plan_id: FREE }), '/z')).status, 500)
})

test('end of plans: an unanswered subscriptions query changes nobody', async () => {
  const cron = () => call('cron/expire-plans', null, { headers: { 'x-cron-secret': process.env.CRON_SECRET as string } })
  const paying = account({ plan_id: PRO, plan_expires_at: at(-1) }), gifted = account({ plan_id: PRO, plan_expires_at: at(-1) }), later = account({ plan_id: PRO, plan_expires_at: at(5) })
  tables.subscriptions = [{ id: 's', user_id: paying.id, stripe_subscription_id: 'sub_1', status: 'active' }]
  down.add('subscriptions')
  assert.equal((await cron()).status, 500)
  assert.ok(tables.users.every(u => u.plan_id === PRO))
  down.clear()
  const r = await cron()
  assert.deepEqual([r.status, r.body.expired, r.body.kept], [200, 1, 1])
  const plan = (u: Row) => tables.users.find(x => x.id === u.id)?.plan_id ?? null
  assert.deepEqual([plan(paying), plan(gifted), plan(later)], [PRO, null, PRO])
})

test('plan features: no plan means the Free plan, a database error is not a lock', async () => {
  const u = account({ plan_id: null })
  const r = await call('billing/plan-features', u, { method: 'GET' })
  assert.deepEqual([r.status, r.body.features.allow_automation, r.body.features.allow_ai, r.body.features.max_quick_replies], [200, true, false, 2])
  down.add('plans')
  assert.equal((await call('billing/plan-features', account({ plan_id: PRO }), { method: 'GET' })).status, 500)
})

test('colours: 3 or 6 digits with or without #, nothing else', () => {
  assert.deepEqual(['#0D6', 'a1B2c3', ' #ABCDEF ', '#12345', '#12345678', 'red', '', null].map(hexColor), ['#00dd66', '#a1b2c3', '#abcdef', null, null, null, null, null])
})

test('domain check: CNAME, a flattened root domain, a proxied one, a wrong one, none', async () => {
  const dns = await import('node:dns')
  const p = (dns as unknown as { default: typeof dns }).default.promises
  const names: Record<string, { c?: string; a?: string[] }> = {
    'waabek.com': { a: ['203.0.113.10'] }, 'app.shop.test': { c: 'waabek.com.', a: ['203.0.113.10'] }, 'shop.test': { a: ['203.0.113.10'] },
    'other.test': { a: ['198.51.100.7'] }, 'chain.test': { c: 'elsewhere.test' },
  }
  const no = () => Promise.reject(Object.assign(new Error('none'), { code: 'ENOTFOUND' }))
  const keep = { c: p.resolveCname, a: p.resolve4, b: p.resolve6 }
  process.env.WHITE_LABEL_CNAME_TARGET = 'waabek.com'
  Object.assign(p, { resolveCname: (h: string) => names[h]?.c ? Promise.resolve([names[h].c]) : no(), resolve4: (h: string) => names[h]?.a ? Promise.resolve(names[h].a) : no(), resolve6: no })
  const sec = await import('../../lib/security')
  let answer: () => unknown = () => { throw new Error('refused') }
  Object.defineProperty(sec, 'safeFetch', { value: async () => answer() })
  try {
    const { checkDomainDns, dnsTarget } = await import('../../lib/white-label-domain')
    assert.equal(dnsTarget(), 'waabek.com')
    const status = async (d: string) => (await checkDomainDns(d)).status
    assert.deepEqual([await status('app.shop.test'), await status('shop.test'), await status('other.test'), await status('chain.test'), await status('nothing.test')], ['ok', 'ok', 'pending', 'pending', 'error'])
    answer = () => ({ status: 200, headers: {}, body: Buffer.from('{"settings":null}'), url: '' })
    assert.equal(await status('other.test'), 'ok')
    answer = () => ({ status: 200, headers: {}, body: Buffer.from('<html>parked</html>'), url: '' })
    assert.equal(await status('other.test'), 'pending')
  } finally { Object.assign(p, { resolveCname: keep.c, resolve4: keep.a, resolve6: keep.b }) }
})
