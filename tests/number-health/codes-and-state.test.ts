// One-time codes (template search, delivery reports), warm-up plans and what a
// number's health says: node scripts/run-ts-tests.mjs tests/number-health
import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import axios from 'axios'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'

const OWNER = '11111111-1111-4111-8111-111111111111', MEMBER = '11111111-1111-4111-8111-111111111113'
const N1 = '22222222-2222-4222-8222-222222222221', N2 = '22222222-2222-4222-8222-222222222222'
const tables: Record<string, Row[]> = {}
let db: FakeDb, tok = '', memberTok = ''
/** What Meta says to a template send; null = accepted. */
let refuse: (name: string, language: string) => number | null = () => null
const sent: string[] = []
const events: Row[] = []

const day = (back: number) => new Date(Date.now() - back * 86400_000).toISOString().slice(0, 10)
const plan = (instance_id: string, p: Row = {}): Row => ({ id: `p-${instance_id}`, user_id: OWNER, instance_id, start_date: day(1), days: 14, start_cap: 50, target_cap: 1000, curve: 'linear', status: 'active', ...p })
const number = (id: string, p: Row = {}): Row => ({ id, user_id: OWNER, instance_type: 'cloud_api', status: 'connected', display_name: id === N1 ? 'One' : 'Two', phone_number: '201111111111', phone_number_id: `pn-${id}`, waba_id: 'w1', access_token: 't', otp_template: null, created_at: '2026-01-01', ...p })

const call = async (path: string, method: string, body: Row = {}, o: { query?: Row; token?: string } = {}) => {
  const handler = (await import(`../../pages/api/${path}`)).default
  const out = { status: 200, body: {} as Record<string, any> }
  const res = { status(s: number) { out.status = s; return res }, json(b: Record<string, any>) { out.body = b; return res }, end() { return res }, setHeader() { return res }, getHeader() { return undefined } }
  await handler({ method, url: `/api/${path}`, query: o.query || {}, body, cookies: {}, headers: { authorization: `Bearer ${o.token || tok}` }, socket: { remoteAddress: '1.1.1.1' } }, res)
  return out
}

before(async () => {
  db = await startFakeDb(tables, { or: true, unique: { number_warmup_plans: ['instance_id'], number_health_state: ['instance_id'], send_quality_settings: ['user_id'] } })
  Object.assign(process.env, { NEXT_PUBLIC_SUPABASE_URL: db.url, SUPABASE_SERVICE_ROLE_KEY: 'k', JWT_SECRET: 'x'.repeat(40) })
  axios.defaults.adapter = async config => {
    const t = JSON.parse(String(config.data)).template
    sent.push(`${t.name}/${t.language.code}`)
    const code = refuse(t.name, t.language.code)
    if (code !== null) throw Object.assign(new Error('Request failed'), { response: { status: 400, data: { error: { code, message: `(#${code}) no` } } } })
    return { data: { messages: [{ id: `wamid.${sent.length}` }] }, status: 200, statusText: 'OK', headers: {}, config } as never
  }
  Object.defineProperty(await import('../../lib/outgoing-webhooks'), 'emitWebhookEvent', { value: async (user: string, event: string, data: Row) => { events.push({ user, event, ...data }) } })
  const { signToken } = await import('../../lib/auth')
  tok = await signToken({ userId: OWNER, email: 'o@example.com', role: 'user', tv: 0 } as never)
  memberTok = await signToken({ userId: MEMBER, email: 'm@example.com', role: 'user', tv: 0 } as never)
})
after(() => db.close())
beforeEach(async () => {
  for (const k of ['otp_codes', 'messages', 'message_send_failures', 'number_health_state', 'number_health_events', 'number_health_alerts', 'number_warmup_plans', 'send_quality_settings', 'system_settings', 'system_logs', 'wa_group_messages', 'notifications', 'rate_limits', 'contacts']) tables[k] = []
  tables.users = [
    { id: OWNER, email: 'o@example.com', role: 'user', is_active: true, sub_account_of: null, token_version: 0, plan_id: 'pro', plan_expires_at: '2999-01-01T00:00:00Z', timezone: 'Africa/Cairo', language: 'en' },
    { id: MEMBER, email: 'm@example.com', role: 'user', is_active: true, sub_account_of: OWNER, token_version: 0 },
  ]
  tables.plans = [{ id: 'pro', name: 'Pro', allow_number_health: true, allow_warmup: true, allow_send_rules: true, allow_messaging_cost: true, max_warmup_numbers: 1 }]
  tables.team_members = [{ id: 't1', owner_id: OWNER, user_id: MEMBER, role: 'admin', status: 'active', permissions: null, numbers_limited: true }]
  tables.team_member_instances = [{ member_user_id: MEMBER, instance_id: N1 }]
  tables.whatsapp_instances = [number(N1), number(N2)]
  refuse = () => null; sent.length = 0; events.length = 0
})

const template = async () => (await import('../../lib/otp-template')).sendOtpTemplate({ phoneNumberId: `pn-${N1}`, accessToken: 't', to: '201000000001', templateName: 'wabek_otp', code: '482913' })

test('the template that worked goes first the next time, and is searched again when it is gone', async () => {
  refuse = (name, language) => (name === 'digits' && language === 'en' ? null : 132001)
  const first = await template()
  assert.equal(first.sent, true); assert.ok(sent.length > 2)
  assert.deepEqual([tables.whatsapp_instances[0].otp_template].map(t => [(t as Row).name, (t as Row).language, (t as Row).asked]), [['digits', 'en', 'wabek_otp']])
  sent.length = 0
  assert.equal((await template()).sent, true)
  assert.deepEqual(sent, ['digits/en'])
  sent.length = 0
  refuse = (name, language) => (name === 'wabek_otp' && language === 'ar' ? null : 132001)
  assert.equal((await template()).usedTemplateName, 'wabek_otp')
  assert.equal(sent[0], 'digits/en')
  assert.equal((tables.whatsapp_instances[0].otp_template as Row).name, 'wabek_otp')
})

test('an expired token or an unreachable customer stops the search; no template at all is told apart', async () => {
  const { noCodeTemplate } = await import('../../lib/otp-template')
  refuse = () => 190
  let r = await template()
  assert.deepEqual([r.sent, sent.length, noCodeTemplate(r.attempts)], [false, 1, false])
  sent.length = 0; refuse = () => 132001
  r = await template()
  assert.deepEqual([r.sent, noCodeTemplate(r.attempts), new Set(sent.map(s => s.split('/')[0])).size], [false, true, 4])
})

test('a code that WhatsApp could not deliver: state, log without the code, message_status event', async () => {
  const { sendOTP } = await import('../../lib/otp')
  const { recordCodeStatus, unreachableLately } = await import('../../lib/otp-delivery')
  const { supabaseAdmin } = await import('../../lib/supabase')
  const s = await sendOTP({ userId: OWNER, phone: '201000000001', purpose: 'login' })
  assert.equal(s.messageId, 'wamid.1')
  const row = tables.otp_codes[0]
  assert.deepEqual([row.wa_message_id, row.instance_id, row.delivery_status, row.source], ['wamid.1', N1, 'sent', 'api'])
  const report = (p: Row) => recordCodeStatus(supabaseAdmin(), { userId: OWNER, instanceIds: [N1], messageId: 'wamid.1', status: 'failed', error: { code: 131026, message: 'Message undeliverable' }, ...p } as never)
  assert.equal(await report({ userId: MEMBER }), false)
  assert.equal(await report({ instanceIds: [N2] }), false)
  assert.equal(row.delivery_status, 'sent')
  assert.equal(await report({}), true)
  assert.equal(await report({}), true) // told twice, counted once
  assert.deepEqual([tables.otp_codes[0].delivery_status, tables.otp_codes[0].delivery_error], ['failed', { code: 131026, message: 'Message undeliverable' }])
  assert.equal(events.length, 1)
  assert.deepEqual([events[0].event, events[0].otp_id, events[0].status, events[0].to], ['message_status', s.otpId, 'failed', '201000000001'])
  assert.equal(tables.message_send_failures.length, 1)
  assert.doesNotMatch(JSON.stringify(tables.message_send_failures), /\b\d{6}\b(?!.*T)/)
  assert.equal(await unreachableLately(supabaseAdmin(), OWNER, '+20 100 000 0001'), true)
  assert.equal(await unreachableLately(supabaseAdmin(), OWNER, '201000000002'), false)
  tables.messages.push({ id: 'm1', user_id: OWNER, direction: 'outbound', to_phone: '201000000001', status: 'delivered', meta: {}, created_at: new Date(Date.now() + 1000).toISOString() })
  assert.equal(await unreachableLately(supabaseAdmin(), OWNER, '201000000001'), false)
})

test('five wrong codes, then "Too many attempts"', async () => {
  const { sendOTP, verifyOTP } = await import('../../lib/otp')
  const s = await sendOTP({ userId: OWNER, phone: '201000000001', purpose: 'login' })
  Object.assign(tables.otp_codes[0], { attempts: 0, is_used: false })
  const said: unknown[] = []
  for (let i = 0; i < 7; i++) said.push((await verifyOTP({ otpId: s.otpId, otp: 'wrong!', userId: OWNER })).reason)
  assert.deepEqual(said, [...Array(5).fill('Invalid OTP'), 'Too many attempts', 'Too many attempts'])
})

test('a finished warm-up is completed and frees its place; resuming checks the limit; editing a paused plan does not start it', async () => {
  tables.number_warmup_plans = [plan(N1, { start_date: day(20) })]
  const start = { instance_id: N2, days: 14, start_cap: 50, target_cap: 1000 }
  assert.equal((await call('number-health/warmup', 'POST', start)).status, 200)
  const over = await call('number-health/warmup', 'POST', { ...start, instance_id: N1 })
  assert.deepEqual([over.status, over.body.code, over.body.limit], [403, 'plan_limit', 1])
  assert.equal((await call('number-health/warmup', 'PATCH', { instance_id: N1, action: 'pause' })).status, 409)

  tables.number_warmup_plans = [plan(N1), plan(N2, { status: 'paused', start_date: day(3) })]
  const edit = await call('number-health/warmup', 'POST', { ...start, target_cap: 2000 })
  assert.equal(edit.status, 200)
  const kept = tables.number_warmup_plans.find(p => p.instance_id === N2)!
  assert.deepEqual([kept.status, kept.target_cap, kept.start_date], ['paused', 2000, day(3)])
  assert.equal((await call('number-health/warmup', 'PATCH', { instance_id: N2, action: 'resume' })).body.code, 'plan_limit')
  assert.equal((await call('number-health/warmup', 'PATCH', { instance_id: N1, action: 'pause' })).status, 200)
  assert.equal((await call('number-health/warmup', 'PATCH', { instance_id: N2, action: 'resume' })).status, 200)
})

test('a team member limited to one number sees and changes that one only', async () => {
  tables.number_health_alerts = [{ id: 'a1', user_id: OWNER, instance_id: N1 }, { id: 'a2', user_id: OWNER, instance_id: N2 }, { id: 'a3', user_id: OWNER, instance_id: null }].map(a => ({ kind: 'flagged', severity: 'critical', details: {}, channels: [], created_at: new Date().toISOString(), read_at: null, ...a }))
  tables.number_warmup_plans = [plan(N2)]
  const o = { token: memberTok }
  const list = await call('number-health/index', 'GET', {}, o)
  assert.deepEqual(list.body.numbers.map((n: Row) => n.id), [N1])
  assert.deepEqual(list.body.alerts.map((a: Row) => a.id).sort(), ['a1', 'a3'])
  assert.equal((await call('number-health/refresh', 'POST', { instance_id: N2 }, o)).status, 404)
  assert.equal((await call('number-health/warmup', 'PATCH', { instance_id: N2, action: 'pause' }, o)).status, 404)
  assert.equal((await call('number-health/alerts', 'POST', { read: 'all' }, o)).status, 200)
  assert.deepEqual(tables.number_health_alerts.map(a => !!a.read_at), [true, false, true])
})

test('a number that is not connected is at risk, not healthy', async () => {
  tables.whatsapp_instances = [number(N1, { status: 'disconnected' }), number(N2, { instance_type: 'wa_web', status: 'disconnected', offline_since: new Date().toISOString() })]
  tables.number_health_state = [{ instance_id: N1, user_id: OWNER, quality_rating: 'GREEN', number_status: 'CONNECTED', restriction: { event: 'X', expiration: 1_700_000_000 } }]
  const r = await call('number-health/index', 'GET')
  assert.deepEqual(r.body.numbers.map((n: Row) => [n.state, n.severity, n.restriction]), [['disconnected', 'critical', null], ['reconnecting', 'info', null]])
})

test('restriction and ban of Meta: a planned switch-off is no ban, a reinstated account is not banned', async () => {
  const { handleNumberHealthWebhook } = await import('../../lib/number-health/server/webhook')
  const { applyCloudSnapshot } = await import('../../lib/number-health/server/health')
  const say = (value: Row) => handleNumberHealthWebhook({ entry: [{ id: 'w1', changes: [{ field: 'account_update', value }] }] })
  const state = () => tables.number_health_state.find(s => s.instance_id === N1)!
  tables.whatsapp_instances = [number(N1)]
  tables.number_health_state = [{ instance_id: N1, user_id: OWNER, number_status: 'CONNECTED', restriction: null, last_checked_at: new Date().toISOString() }]
  await say({ event: 'DISABLED_UPDATE', ban_info: { waba_ban_state: 'SCHEDULE_FOR_DISABLE', waba_ban_date: 'x' } })
  assert.deepEqual([state().number_status, !!state().restriction], ['CONNECTED', true])
  // An hour later the number still answers "CONNECTED": the note stays for a day.
  const inst = tables.whatsapp_instances[0]
  const graph = () => applyCloudSnapshot(inst as never, { number_status: 'CONNECTED' }, 'graph')
  await graph(); assert.ok(state().restriction)
  ;(state().restriction as Row).since = new Date(Date.now() - 2 * 86400_000).toISOString()
  await graph(); assert.equal(state().restriction, null)
  await say({ event: 'DISABLED_UPDATE', ban_info: { waba_ban_state: 'DISABLE' } })
  assert.equal(state().number_status, 'BANNED')
  await say({ event: 'DISABLED_UPDATE', ban_info: { waba_ban_state: 'REINSTATE' } })
  assert.deepEqual([state().number_status, state().restriction], ['CONNECTED', null])
})

test('the budget is only removed when asked for, and a changed budget may alert again', async () => {
  tables.send_quality_settings = [{ user_id: OWNER, monthly_budget: 200, alert_in_app: false, alert_email: false, alert_push: false }]
  assert.equal((await call('number-health/settings', 'PUT', { monthly_budget: null })).body.code, 'budget_clear')
  assert.equal((await call('number-health/settings', 'PUT', { budget_block: false })).body.settings.monthly_budget, 200)
  assert.equal((await call('number-health/settings', 'PUT', { monthly_budget: null, no_budget: true })).body.settings.monthly_budget, null)
  const { raiseAlert } = await import('../../lib/number-health/server/alerts')
  const raise = (budget: number, month = '2026-12') => raiseAlert({ userId: OWNER, kind: 'budget_reached', vars: {}, same: { month, budget } })
  assert.ok(await raise(50)); assert.equal(await raise(50), null)
  assert.ok(await raise(80)); assert.ok(await raise(80, '2027-01')); assert.equal(await raise(80, '2027-01'), null)
})
