// Plans found by their fixed code, one list of plan fields for creating and
// editing, the audiences of admin e-mails, and maintenance mode.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'

const day = 86_400_000
const at = (d: number) => new Date(Date.now() + d * day).toISOString()
const plans: Row[] = []
const users: Row[] = []
const settings: Row[] = []
const contacts: Row[] = []
const tables: Record<string, Row[]> = { plans, users, system_settings: settings, contacts, subscriptions: [], platform_trials: [], sub_accounts: [], team_members: [], auth_sessions: [], governance_settings: [] }
let db: FakeDb
before(async () => {
  db = await startFakeDb(tables, { or: true })
  process.env.NEXT_PUBLIC_SUPABASE_URL = db.url
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'k'
  process.env.JWT_SECRET = 'admin-test-secret-0123456789abcdefgh'
})
after(() => db.close())
const set = (list: Row[], rows: Row[]) => list.splice(0, list.length, ...rows)

test('a renamed Free plan keeps its limits, a missing one never means everything', async () => {
  const { checkPlanFeature, checkPlanLimit, getUserPlanOrThrow } = await import('../../lib/middleware')
  set(users, [{ id: 'u1', plan_id: null, plan_expires_at: null, trial_ends_at: null }])
  set(contacts, Array.from({ length: 100 }, (_, i) => ({ id: `c${i}`, user_id: 'u1' })))
  set(plans, [
    { id: 'p1', name: 'Starter Free', code: 'free', max_contacts: 100, allow_ai: false },
    { id: 'p0', name: 'Free', code: null, max_contacts: -1, allow_ai: true }, // the admin's own plan of that name
  ])
  assert.equal((await checkPlanLimit('u1', 'contacts')).allowed, false)
  assert.equal(await checkPlanFeature('u1', 'allow_ai'), false)
  assert.equal((await getUserPlanOrThrow('u1'))?.id, 'p1')

  set(plans, [{ id: 'p2', name: 'Pro', code: 'pro', max_contacts: -1, allow_ai: true }])
  assert.equal((await checkPlanLimit('u1', 'contacts')).allowed, false)
  assert.equal(await checkPlanFeature('u1', 'allow_ai'), false)

  set(plans, []) // no plans configured at all: nothing to compare with
  assert.equal((await checkPlanLimit('u1', 'contacts')).allowed, true)

  const { planCodeOf } = await import('../../lib/plan-codes')
  assert.deepEqual([planCodeOf({ name: ' PRO ' }), planCodeOf({ name: 'Pro', code: null }), planCodeOf({ name: 'Gold', code: 'pro' }), planCodeOf({ name: 'Gold' })], ['pro', '', 'pro', ''])
})

test('creating a plan stores every switch and limit the editor has', async () => {
  const { checkPlanInput, PLAN_FEATURES, PLAN_LIMITS } = await import('../../lib/plan-fields')
  const body = { name: ' Gold ', price_monthly: 9.5, ...Object.fromEntries(PLAN_FEATURES.map(k => [k, true])), ...Object.fromEntries(PLAN_LIMITS.map(k => [k, 7])), stripe_price_id_monthly: '', id: 'x', code: 'free' }
  const r = checkPlanInput(body, 'create')
  assert.ok(r.ok)
  assert.equal(r.values.name, 'Gold')
  for (const k of [...PLAN_FEATURES, ...PLAN_LIMITS]) assert.ok(k in r.values, k)
  assert.equal('id' in r.values || 'code' in r.values, false)
  assert.equal(checkPlanInput({ name: 'x', max_contacts: 1.5 }, 'create').ok, false)
  assert.equal(checkPlanInput({ name: 'x', max_contacts: -2 }, 'create').ok, false)
  assert.equal(checkPlanInput({ price_monthly: 1 }, 'create').ok, false)
  assert.equal(checkPlanInput({ price_monthly: 1 }, 'edit').ok, true)
})

test('each audience finds the people it names', async () => {
  const { loadAudienceContext, parseAudience, scanRecipients } = await import('../../lib/email-broadcasts')
  const { supabaseAdmin } = await import('../../lib/supabase')
  set(plans, [{ id: 'free', name: 'Free', code: 'free' }, { id: 'pro', name: 'Pro', code: 'pro' }])
  const u = (id: string, p: Row = {}): Row => ({ id, email: `${id}@example.test`, name: id, language: 'en', plan_id: 'free', plan_expires_at: null, plan_ended_at: null, is_active: true, sub_account_of: null, marketing_opt_out: false, ...p })
  set(users, [
    u('a-free'), u('b-ended', { plan_ended_at: at(-5) }), u('c-trial', { plan_id: 'pro', plan_expires_at: at(4) }),
    u('d-renews', { plan_id: 'pro', plan_expires_at: at(4) }), u('e-stops', { plan_id: 'pro', plan_expires_at: at(4) }),
    u('f-reseller', { plan_id: 'pro', plan_expires_at: at(20) }), u('g-manual', { plan_id: 'pro', plan_expires_at: at(3) }),
    u('h-unsubscribed', { marketing_opt_out: true }), u('i-gift', { plan_id: 'pro', plan_expires_at: at(60) }),
  ])
  const sub = (id: string, user_id: string, sid: string | null, extra: Row = {}): Row => ({ id, user_id, stripe_subscription_id: sid, status: 'active', cancel_at_period_end: false, manual_payment_id: null, current_period_end: at(4), ...extra })
  tables.subscriptions.push(sub('1', 'd-renews', 'sub_1'), sub('2', 'e-stops', 'apple:2', { cancel_at_period_end: true }), sub('3', 'f-reseller', 'rs:sub_3'), sub('4', 'g-manual', null, { manual_payment_id: 'm1' }), sub('5', 'i-gift', null))
  tables.platform_trials.push({ id: 't1', user_id: 'c-trial', status: 'active', ends_at: at(4) }, { id: 't2', user_id: 'b-ended', status: 'expired', ends_at: at(-5) })
  const names = async (input: Row) => {
    const p = parseAudience(input); assert.ok('audience' in p)
    const client = supabaseAdmin()
    return (await scanRecipients(client, p.audience, await loadAudienceContext(client, p.audience))).recipients.map(r => r.id)
  }
  assert.deepEqual(await names({ segment: 'all', plans: ['free'] }), ['a-free', 'b-ended'])
  assert.deepEqual(await names({ segment: 'trial' }), ['c-trial'])
  assert.deepEqual(await names({ segment: 'expired' }), ['b-ended'])
  assert.deepEqual(await names({ segment: 'expiring', expiring_days: 7 }), ['c-trial', 'e-stops', 'g-manual'])
  assert.deepEqual(await names({ segment: 'paying' }), ['d-renews', 'e-stops', 'f-reseller', 'g-manual'])
  assert.deepEqual(await names({ segment: 'paying', source: 'stripe' }), ['d-renews'])
  assert.deepEqual(await names({ segment: 'paying', source: 'reseller' }), ['f-reseller'])
  assert.deepEqual(await names({ segment: 'paying', source: 'manual' }), ['g-manual'])
})

test('maintenance mode closes the dashboard to customers, not to admins', async () => {
  const { getAuthUser, signToken } = await import('../../lib/auth')
  const { clearSettingsCache } = await import('../../lib/settings')
  set(users, [{ id: 'cust', email: 'c@example.test', role: 'user', is_active: true, sub_account_of: null, token_version: 0 }, { id: 'boss', email: 'b@example.test', role: 'admin', is_active: true, sub_account_of: null, token_version: 0 }])
  const ask = async (id: string, lang = 'en') => getAuthUser({ headers: { authorization: `Bearer ${await signToken({ userId: id, email: 'x', role: 'user', tv: 0 } as never)}` }, cookies: { wabek_lang: lang }, socket: {}, url: '/api/x', method: 'GET' } as never)
  assert.equal((await ask('cust')).ok, true)
  for (const value of ['true', true]) {
    set(settings, [{ key: 'maintenance_mode', value }]); clearSettingsCache()
    const r = await ask('cust', 'fr')
    assert.ok(!r.ok); assert.deepEqual([r.status, r.code, /Maintenance/.test(r.error)], [503, 'maintenance', true])
    assert.equal((await ask('boss')).ok, true)
  }
  set(settings, [{ key: 'maintenance_mode', value: 'false' }]); clearSettingsCache()
  assert.equal((await ask('cust')).ok, true)
})
