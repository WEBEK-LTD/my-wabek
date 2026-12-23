// Invitation links give what they promise, whichever way the person signs up;
// refunds and disputes take back the reseller's earning in proportion.
import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import { startFakeDb, type FakeDb } from '../governance/fake-postgrest'

const R = 'r1'
let fake: FakeDb
const plan = { id: 'rp1', reseller_id: R, base_plan_id: 'pro', is_active: true, custom_name: 'Gold', base_plan: { id: 'pro', name: 'Pro', is_active: true } }
const invite = (code: string, more: Record<string, unknown> = {}) => ({
  id: `i-${code}`, code, reseller_id: R, is_active: true, use_count: 0, max_uses: null, trial_days: 14, discount_pct: 0, expires_at: null, reseller_plan: plan, ...more,
})

let taken = false
before(async () => {
  fake = await startFakeDb({
    users: [{ id: R, name: 'Agency', email: 'a@x.test' }],
    plans: [{ id: 'free', name: 'Free' }, { id: 'pro', name: 'Pro', is_active: true }],
    reseller_profiles: [{ user_id: R, is_approved: true }, { user_id: 'r2', is_approved: false }],
    reseller_invites: [
      invite('GOLD'), invite('ANYPLAN', { reseller_plan: null }), invite('OLD', { expires_at: '2020-01-01T00:00:00Z' }),
      invite('FULL', { max_uses: 2, use_count: 2 }), invite('PENDING', { reseller_id: 'r2' }),
    ],
    reseller_referrals: [], system_settings: [], otp_pending: [], activity_logs: [], white_label_settings: [], platform_trials: [], affiliate_clicks: [],
  }, {
    // Migration 557: checks and counts one use in one step.
    rpc: { use_reseller_invite: a => {
      const i = fake.tables.reseller_invites.find(x => x.id === a.p_id)!
      if (taken || (i.max_uses && Number(i.use_count) >= Number(i.max_uses))) return false
      i.use_count = Number(i.use_count) + 1
      return true
    } },
  })
  process.env.NEXT_PUBLIC_SUPABASE_URL = fake.url
  process.env.NEXT_PUBLIC_SUPABASE_DATABASE_URL = fake.url
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'k'
  process.env.JWT_SECRET = 'x'.repeat(40)
})
after(() => fake.close())

function call(handler: (req: never, res: never) => unknown, req: Record<string, unknown>): Promise<{ status: number; body: any }> {
  return new Promise((resolve, reject) => {
    let status = 200
    const res: Record<string, unknown> = {
      setHeader: () => res, getHeader: () => undefined, status: (s: number) => { status = s; return res },
      json: (body: unknown) => { resolve({ status, body }); return res }, end: () => { resolve({ status, body: null }); return res },
    }
    Promise.resolve(handler({ headers: {}, cookies: {}, query: {}, socket: { remoteAddress: '10.0.0.9' }, ...req } as never, res as never)).catch(reject)
  })
}

test('the sign-up page only promises a trial the link can give', async () => {
  const { default: handler } = await import('../../pages/api/reseller/validate-code')
  const get = (code: string) => call(handler, { method: 'GET', query: { code } })
  const gold = await get('gold')
  assert.equal(gold.body.invite.trial_days, 14)
  assert.equal(gold.body.invite.plan.custom_name, 'Gold')
  assert.equal(gold.body.invite.reseller_name, 'Agency')
  const any = await get('ANYPLAN')
  assert.equal(any.status, 200)
  assert.equal(any.body.invite.trial_days, 0, 'no plan to try, no trial shown')
  assert.deepEqual([(await get('OLD')).status, (await get('FULL')).status, (await get('PENDING')).status, (await get('NOPE')).status], [410, 410, 404, 404])
})

test('sign-up with a link: linked to the reseller, trial open, in the language of the form', async () => {
  const { default: handler } = await import('../../pages/api/auth/register')
  const body = { email: 'new@x.test', password: 'Passw0rd!x', name: 'New Client', invite_code: 'gold' }
  const r = await call(handler, { method: 'POST', body, cookies: { wabek_lang: 'fr' } })
  assert.equal(r.status, 201)
  assert.equal(r.body.invite_applied, true)
  const u = fake.tables.users.find(x => x.email === 'new@x.test')!
  assert.equal(u.referred_by, R)
  assert.equal(u.language, 'fr')
  assert.equal(u.plan_id, 'pro')
  const days = (Date.parse(String(u.plan_expires_at)) - Date.now()) / 86400_000
  assert.ok(days > 13.9 && days < 14.1)
  assert.equal(fake.tables.reseller_referrals.filter(x => x.referred_user_id === u.id).length, 1)
  assert.equal(fake.tables.reseller_invites.find(x => x.code === 'GOLD')!.use_count, 1)
})

test('somebody else took the last use a moment ago: an ordinary account, and the page is told', async () => {
  const { default: handler } = await import('../../pages/api/auth/register')
  taken = true
  const r = await call(handler, { method: 'POST', body: { email: 'late@x.test', password: 'Passw0rd!x', name: 'Late', invite_code: 'gold' } })
  taken = false
  assert.deepEqual([r.status, r.body.invite_applied], [201, false])
  const u = fake.tables.users.find(x => x.email === 'late@x.test')!
  assert.deepEqual([u.referred_by, u.plan_expires_at ?? null], [null, null])
  assert.equal(fake.tables.reseller_referrals.some(x => x.referred_user_id === u.id), false)
})

test('the phone app names its language; an unknown one falls back to English', async () => {
  const { default: handler } = await import('../../pages/api/auth/register')
  const post = (email: string, language: string) => call(handler, { method: 'POST', body: { email, password: 'Passw0rd!x', name: 'App User', language } })
  await post('app@x.test', 'ar'); await post('app2@x.test', 'de')
  assert.equal(fake.tables.users.find(x => x.email === 'app@x.test')!.language, 'ar')
  assert.equal(fake.tables.users.find(x => x.email === 'app2@x.test')!.language, 'en')
})

test('a Google sign-up keeps the invitation and the language', async () => {
  const { findOrCreateOAuthUser } = await import('../../lib/auth')
  const { setOAuthStateCookie, takeOAuthStateCookie } = await import('../../lib/auth-flows')
  let cookie = ''
  const res = { getHeader: () => undefined, setHeader: (_n: string, v: string | string[]) => { cookie = [v].flat().pop() as string } }
  setOAuthStateCookie(res as never, { v: 'verifier', r: '/dashboard', p: 'google', t: Date.now(), i: 'GOLD' })
  const [name, value] = [cookie.slice(0, cookie.indexOf('=')), cookie.slice(cookie.indexOf('=') + 1, cookie.indexOf(';'))]
  const state = takeOAuthStateCookie({ cookies: { [name]: value } } as never, res as never)
  assert.equal(state?.i, 'GOLD')
  const r = await findOrCreateOAuthUser({ email: 'g@x.test', email_confirmed_at: '2026-01-01', app_metadata: { provider: 'google' }, user_metadata: {} }, { referredBy: R, language: 'tr' })
  assert.ok(r.ok && r.created)
  assert.equal(r.ok && r.user.referred_by, R)
  assert.equal(r.ok && r.user.language, 'tr')
})

test('how much a refund or dispute takes back', async () => {
  const { disputeShare, reverseResellerEarning } = await import('../../lib/reseller-reversal')
  assert.equal(disputeShare({ amount: 5000, status: 'needs_response' }, 10000), 0.5)
  assert.equal(disputeShare({ amount: 10000, status: 'lost' }, 10000), 1)
  assert.equal(disputeShare({ amount: 10000, status: 'won' }, 10000), 0)
  assert.equal(disputeShare({ amount: 10000, status: 'warning_needs_response' }, 10000), 0, 'an inquiry moves no money')
  const calls: unknown[] = []
  const db = { rpc: async (n: string, a: unknown) => { calls.push([n, a]); return { data: [], error: null } } }
  await reverseResellerEarning(db as never, { invoice: 'in_1', amount: 10000, amount_refunded: 2500 } as never)
  await reverseResellerEarning(db as never, { invoice: null, amount: 10000, amount_refunded: 2500 } as never)
  assert.deepEqual(calls, [['reseller_reverse_earning', { p_invoice: 'in_1', p_refund: 0.25, p_dispute: null }]])
  await assert.rejects(reverseResellerEarning({ rpc: async () => ({ data: null, error: { message: 'down' } }) } as never, { invoice: 'in_1', amount: 1, amount_refunded: 1 } as never), /down/, 'Stripe must send it again')
})
