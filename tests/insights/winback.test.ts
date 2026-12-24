// Win-back from the at-risk list: a failed one can be tried again the same day,
// one that may have arrived cannot; an unused coupon goes; a problem of the
// account stops the run and names who is left.
// Run: node scripts/run-ts-tests.mjs tests/insights/winback.test.ts
import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'

const U = randomUUID(), A = randomUUID(), B = randomUUID(), C = randomUUID(), OUT = randomUUID(), INSTA = randomUUID()
const contact = (id: string, phone: string, more: Row = {}): Row => ({ id, user_id: U, phone, name: 'Sara Ali', variables: {}, opted_out: false, is_blocked: false, ...more })
const tables: Record<string, Row[]> = {
  auto_campaigns: [{ id: 'camp', user_id: U, kind: 'winback', config: {} }], auto_campaign_sends: [], coupons: [], messages: [], system_settings: [], user_subscriptions: [],
  message_send_failures: [], rate_limits: [], business_profiles: [], growth_settings: [],
  contacts: [contact(A, '966500000001'), contact(B, '966500000002'), contact(C, '966500000003'), contact(OUT, '966500000004', { opted_out: true }), contact(INSTA, 'x-ig-1')],
  plans: [{ id: 'pro', name: 'Pro', allow_loyalty: true, max_coupons: -1, max_messages: -1 }],
  users: [{ id: U, email: 'o@example.com', name: 'Shop', role: 'user', is_active: true, sub_account_of: null, plan_id: 'pro' }],
  whatsapp_instances: [{ id: 'wa1', user_id: U, instance_type: 'wa_web', status: 'connected', is_default: true, created_at: '2026-01-01T00:00:00Z' }],
}
let db: FakeDb, winback: typeof import('../../lib/insights/winback')
let answers: Array<Record<string, unknown>> = []
const sentTo: string[] = []
before(async () => {
  db = await startFakeDb(tables, { or: true, unique: { auto_campaign_sends: ['campaign_id', 'phone', 'period_key'], coupons: ['user_id', 'code'] } })
  Object.assign(process.env, { NEXT_PUBLIC_SUPABASE_URL: db.url, SUPABASE_SERVICE_ROLE_KEY: 'k', JWT_SECRET: 'x'.repeat(40) })
  const send = async (p: { phone: string }) => { sentTo.push(p.phone); return answers.shift() || { ok: true } }
  Object.defineProperty(await import('../../lib/growth/send'), 'sendGrowthMessage', { value: send })
  winback = await import('../../lib/insights/winback')
})
after(() => db.close())
beforeEach(() => { answers = []; sentTo.length = 0; tables.auto_campaign_sends.length = 0; tables.coupons.length = 0 })
const run = (ids: string[], budgetMs = 60_000) => winback.sendWinBack(U, ids, { budgetMs })
const states = (r: { results: Array<{ status: string }> }) => r.results.map(x => x.status)

test('failed: again the same day; sent or unclear: not twice', async () => {
  answers = [{ ok: false, code: 'recipient_not_on_whatsapp', error: 'not on WhatsApp' }]
  assert.deepEqual(states(await run([A])), ['failed'])
  assert.deepEqual(states(await run([A])), ['sent'])
  assert.deepEqual(states(await run([A])), ['already_sent'])
  assert.equal(tables.auto_campaign_sends.length, 1)
  answers = [{ ok: false, code: 'not_confirmed', error: 'timeout' }]
  assert.deepEqual(states(await run([B])), ['failed'])
  assert.deepEqual(states(await run([B])), ['already_sent'])
})

test('people who cannot be reached are skipped with the reason', async () => {
  const r = await run([OUT, INSTA])
  assert.deepEqual(r.results.map(x => x.code), ['opted_out', 'invalid_phone'])
  assert.equal(sentTo.length, 0)
})

test('a problem of the account stops the run; nobody else is used up', async () => {
  answers = [{ ok: true }, { ok: false, code: 'plan_limit', error: 'limit' }]
  const r = await run([A, B, C])
  assert.deepEqual([states(r), r.left, r.stopped], [['sent'], [B, C], 'plan_limit'])
  assert.deepEqual(states(await run([B, C])), ['sent', 'sent'])
})

test('out of time: the rest is left for the next call', async () => {
  const r = await run([A, B, C], 0)
  assert.deepEqual([states(r), r.left, r.stopped], [['sent'], [B, C], null])
})
