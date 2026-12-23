// Limits of the settings, the password rule, keys per AI provider, and support: search, reply, reminder.
// Run: node scripts/run-ts-tests.mjs tests/admin/panel.test.ts
import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'
import { limitedNumber, settingProblem } from '../../lib/setting-limits'
import emailTexts from '../../locales/admin/email-templates'

const ADMIN = '99999999-9999-4999-8999-999999999999', SARA = '11111111-1111-4111-8111-111111111111'
const T = (n: number) => `22222222-2222-4222-8222-22222222222${n}`
const HOUR = 3600_000
const tables: Record<string, Row[]> = {}
const down = new Set<string>()
const mails: { to: string; text: string }[] = []
let db: FakeDb, token = ''
const call = async (path: string, o: { method?: string; body?: unknown; query?: Row } = {}) => {
  const handler = (await import(`../../pages/api/admin/${path}`)).default
  const out = { status: 200, body: {} as Record<string, any> }
  const res = { status(s: number) { out.status = s; return res }, json(b: Record<string, any>) { out.body = b; return res }, end() { return res }, setHeader() { return res } }
  await handler({ method: o.method || 'GET', url: `/api/admin/${path}`, query: o.query || {}, body: o.body, cookies: {}, headers: { authorization: `Bearer ${token}` }, socket: {} }, res)
  return out
}
const setting = (key: string) => { const v = tables.system_settings.find(s => s.key === key)?.value; try { return JSON.parse(String(v)) } catch { return v } }

before(async () => {
  db = await startFakeDb(tables, { down, or: true })
  Object.assign(process.env, { NEXT_PUBLIC_SUPABASE_URL: db.url, SUPABASE_SERVICE_ROLE_KEY: 'k', JWT_SECRET: 'x'.repeat(40) })
  delete process.env.DEEPSEEK_API_KEY
  Object.defineProperty(await import('../../lib/email'), 'sendEmail', { value: async (m: { to: string; text: string }) => { mails.push(m); return true } })
  token = await (await import('../../lib/auth')).signToken({ userId: ADMIN, email: 'admin@wabek.test', role: 'admin', tv: 0 } as never)
})
after(() => db.close())
beforeEach(async () => {
  for (const k of ['system_settings', 'system_logs', 'support_tickets', 'support_messages', 'notifications', 'whatsapp_instances', 'push_tokens', 'messaging_rates', 'contacts', 'email_templates', 'account_governance', 'auth_sessions']) tables[k] = []
  tables.users = [
    { id: ADMIN, email: 'admin@wabek.test', role: 'admin', is_active: true, name: 'Admin' },
    { id: SARA, email: 'sara@shop.test', role: 'user', is_active: true, name: 'Sara' },
  ]
  mails.length = 0; down.clear()
  ;(await import('../../lib/settings')).clearSettingsCache()
})

test('settings with limits: what is refused, and what the system works with', async () => {
  assert.equal(settingProblem('otp_max_attempts', '3'), null)
  for (const bad of ['', '2', '11', '3.5', 'abc', null]) assert.equal(settingProblem('otp_max_attempts', bad), 'number')
  assert.equal(settingProblem('maintenance_mode', 'yes'), 'boolean')
  assert.equal(settingProblem('otp_template_name', 'My template'), 'template_name')
  assert.equal(settingProblem('platform_name', ''), null)
  assert.deepEqual([limitedNumber('otp_max_attempts', '3'), limitedNumber('otp_max_attempts', 0), limitedNumber('otp_max_attempts', ''), limitedNumber('lockout_minutes', 99999)], [3, 3, 5, 1440])

  const bad = await call('settings', { method: 'PUT', body: { otp_expiry_minutes: '0', support_note: 'x' } })
  assert.deepEqual([bad.status, bad.body.code, bad.body.fields], [400, 'setting_invalid', ['otp_expiry_minutes']])
  assert.equal(tables.system_settings.length, 0)
  assert.equal((await call('settings', { method: 'PUT', body: { otp_expiry_minutes: '7' } })).status, 200)
  assert.equal(await (await import('../../lib/settings')).settingNumber('otp_expiry_minutes'), 7)
  down.add('system_settings')
  assert.equal((await call('settings')).status, 500)
})

test('password rule: always 8 characters, letters and numbers only when switched on', async () => {
  const { newPasswordProblem, passwordProblem } = await import('../../lib/password-rule')
  assert.equal((await newPasswordProblem('short1'))?.code, 'password_too_short')
  assert.equal(await newPasswordProblem('onlyletters'), null)
  tables.system_settings = [{ key: 'require_strong_password', value: '"true"' }]
  ;(await import('../../lib/settings')).clearSettingsCache()
  assert.equal((await newPasswordProblem('onlyletters'))?.code, 'password_weak')
  assert.equal(await newPasswordProblem('كلمةسرقوية7'), null)
  for (const p of ['12345678', 'Password123!', 'qwerty2024']) assert.equal(passwordProblem(p, true)?.code, 'password_weak')
  assert.equal(passwordProblem('a1'.repeat(200), false)?.code, 'password_too_long')
})

test('AI keys: one per provider, a provider without a key is refused, the old shared field is split', async () => {
  tables.system_settings = [{ key: 'ai_provider', value: '"deepseek"' }, { key: 'ai_deepseek_api_key', value: '"sk-deep-1234567890"' }]
  const first = (await call('ai-settings')).body.settings
  assert.equal(first.has_ai_deepseek_api_key, 'true')
  assert.equal(first.has_ai_openai_api_key, undefined)
  assert.equal(JSON.stringify(first).includes('sk-deep-1234567890'), false)
  assert.equal((await call('ai-settings', { method: 'PUT', body: { ai_provider: 'openai' } })).body.code, 'provider_key_missing')
  assert.equal(setting('ai_provider'), 'deepseek')
  assert.equal((await call('ai-settings', { method: 'PUT', body: { ai_provider: 'openai', ai_openai_api_key: 'sk-open-1234567890' } })).status, 200)
  assert.deepEqual([setting('ai_provider'), setting('ai_deepseek_api_key'), setting('ai_openai_api_key')], ['openai', 'sk-deep-1234567890', 'sk-open-1234567890'])
  // Before, the DeepSeek field held the key of whichever provider was chosen.
  tables.system_settings = [{ key: 'ai_provider', value: '"openai"' }, { key: 'ai_deepseek_api_key', value: '"sk-open-old-123456"' }]
  assert.equal((await call('ai-settings', { method: 'PUT', body: { ai_deepseek_api_key: 'sk-deep-new-123456' } })).status, 200)
  assert.deepEqual([setting('ai_openai_api_key'), setting('ai_deepseek_api_key')], ['sk-open-old-123456', 'sk-deep-new-123456'])
})

test('support: search in all tickets, send and resolve, no mail to an account without a mailbox', async () => {
  tables.support_tickets = [
    { id: T(1), user_id: SARA, ticket_number: 7301, subject: 'Campaign stuck', status: 'open', priority: 'normal', updated_at: '2026-12-01T00:00:00Z' },
    { id: T(2), user_id: ADMIN, ticket_number: 7302, subject: 'Other', status: 'open', priority: 'normal', updated_at: '2026-12-02T00:00:00Z' },
  ]
  const found = async (q: string) => (await call('support/tickets', { query: { q } })).body.tickets.map((t: Row) => t.ticket_number)
  assert.deepEqual(await found('stuck'), [7301])
  assert.deepEqual(await found('#٧٣٠٢'), [7302])
  assert.deepEqual(await found('sara@shop.test'), [7301])
  assert.equal((await call('support/tickets', { query: { q: 'stuck' } })).body.openCount, 2)

  tables.support_tickets.forEach(t => { t.users = tables.users.find(u => u.id === t.user_id) })
  const done = await call('support/reply', { method: 'POST', body: { ticket_id: T(1), content: 'Fixed now.', resolve: true } })
  assert.deepEqual([done.status, done.body.status, done.body.results.email], [200, 'resolved', 'sent'])
  assert.ok(tables.support_tickets[0].resolved_at)
  assert.equal(mails.length, 1)
  ;(tables.support_tickets[0].users as Row).email = 'abc@wix.waabek.com'
  const no = await call('support/reply', { method: 'POST', body: { ticket_id: T(1), content: 'Hello' } })
  assert.deepEqual([no.body.status, no.body.results.email, no.body.results.email_reason], ['pending', 'skipped', 'no_email'])
})

test('support reminder: only customers without an answer for a day, once a day', async () => {
  const { remindUnansweredTickets, waitingTickets } = await import('../../lib/support-reminder')
  const now = Date.parse('2026-12-20T12:00:00Z'), ago = (h: number) => new Date(now - h * HOUR).toISOString()
  tables.support_tickets = [1, 2, 3].map(n => ({ id: T(n), ticket_number: 7300 + n, subject: 's', status: 'open', created_at: ago(100) }))
  tables.support_messages = [
    { ticket_id: T(1), sender_type: 'user', created_at: ago(72) }, { ticket_id: T(1), sender_type: 'ai', created_at: ago(71) }, { ticket_id: T(1), sender_type: 'user', created_at: ago(2) },
    { ticket_id: T(2), sender_type: 'user', created_at: ago(90) }, { ticket_id: T(2), sender_type: 'admin', created_at: ago(50) }, { ticket_id: T(2), sender_type: 'user', created_at: ago(5) },
    { ticket_id: T(3), sender_type: 'user', created_at: ago(30) },
  ]
  assert.deepEqual(waitingTickets(tables.support_tickets as { id: string }[], tables.support_messages as never, now).map(w => w.ticket.id), [T(1), T(3)])
  assert.equal(await remindUnansweredTickets(now), 2)
  assert.deepEqual(tables.notifications.map(n => [n.user_id, n.code, (n.params as Row).n, (n.params as Row).days]), [[ADMIN, 'support_waiting', 2, 3]])
  assert.equal(await remindUnansweredTickets(now + HOUR), 0)
  assert.equal(await remindUnansweredTickets(now + 25 * HOUR), 3)
  assert.equal(mails.length, 2)
})

test('rates: a missing note stays, a price above the limit is refused', async () => {
  tables.messaging_rates = [{ market: 'EG', category: 'utility', price: 0.01, verify: true, notes: 'from the list' }]
  assert.equal((await call('messaging-rates', { method: 'PUT', body: { rows: [{ market: 'EG', category: 'utility', price: 0.02 }] } })).status, 200)
  assert.deepEqual([tables.messaging_rates[0].price, tables.messaging_rates[0].verify, tables.messaging_rates[0].notes], [0.02, false, 'from the list'])
  assert.equal((await call('messaging-rates', { method: 'PUT', body: { rows: [{ market: 'EG', category: 'utility', price: 11 }] } })).status, 400)
})

test('every e-mail variable has a description in every language', async () => {
  const { EMAIL_VARS } = await import('../../lib/email-templates')
  for (const lang of ['en', 'ar', 'fr', 'tr'] as const) {
    assert.deepEqual(Object.keys(EMAIL_VARS).filter(v => !(emailTexts[lang] as Record<string, string>)[`var_${v}`]), [], lang)
  }
})
