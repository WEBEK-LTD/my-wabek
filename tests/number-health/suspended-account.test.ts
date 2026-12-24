// A suspended account: nobody of it signs in, nothing goes out, and its
// campaigns wait for the owner. The real handlers against an in-memory
// PostgREST. (Requests, API keys, phones: tests/governance/account-access.test.ts.)
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'

const users: Row[] = []
const tables: Record<string, Row[]> = {
  users, plans: [], team_members: [], system_settings: [], system_logs: [], auth_sessions: [], mobile_push_tokens: [],
  whatsapp_instances: [], contacts: [], messages: [], campaigns: [], email_mkt_campaigns: [], wa_group_sends: [], reseller_campaigns: [],
  contracts: [], contract_events: [], ai_settings: [],
}
const SUSPENDED = { error: 'Account suspended', code: 'account_suspended' }
const PHONE = '201000000000'
let db: FakeDb
/** Stands in for the WhatsApp Web server: what really went out. */
let delivered = 0
const waServer = createServer((_, res) => { delivered++; res.end(JSON.stringify({ messageId: randomUUID() })) })

function user(p: Partial<Row> = {}): Row {
  const r = { id: randomUUID(), email: `${randomUUID().slice(0, 8)}@example.com`, role: 'user', is_active: true, is_verified: true, sub_account_of: null, token_version: 0, otp_mode: 'disabled', ...p }
  users.push(r)
  return r
}
async function call(route: string, p: Record<string, unknown>) {
  const res = {
    code: 200, body: null as unknown, getHeader() { return undefined }, setHeader() { return this },
    status(n: number) { this.code = n; return this }, json(b: unknown) { this.body = b; return this },
  }
  await (await import(`../../pages/api/${route}`)).default({ method: 'POST', headers: {}, cookies: {}, socket: {}, url: '/api/test', query: {}, body: {}, ...p }, res)
  return { code: res.code, body: res.body }
}

before(async () => {
  db = await startFakeDb(tables)
  await new Promise<void>(ready => waServer.listen(0, '127.0.0.1', ready))
  Object.assign(process.env, {
    WA_WEB_SERVER_URL: `http://127.0.0.1:${(waServer.address() as { port: number }).port}`, WA_WEB_SERVER_SECRET: 'wa-test-secret',
    NEXT_PUBLIC_SUPABASE_URL: db.url, SUPABASE_SERVICE_ROLE_KEY: 'service-role-test',
    JWT_SECRET: 'suspended-test-secret-0123456789abcdef', CRON_SECRET: 'cron-test-secret-0123456789abcdef',
  })
})
after(async () => { waServer.close(); await db.close() })

test('sign-in: the owner and the team are refused with the same answer', async () => {
  const { hashPassword } = await import('../../lib/auth')
  const { requireSecondFactor } = await import('../../lib/auth-flows')
  const password_hash = await hashPassword('correct horse')
  const owner = user({ password_hash })
  const member = user({ password_hash, sub_account_of: owner.id })
  tables.team_members.push({ id: randomUUID(), owner_id: owner.id, user_id: member.id, status: 'active', role: 'agent', permissions: null })
  const signIn = (u: Row, password = 'correct horse') => call('auth/login', { body: { email: u.email, password } })
  assert.equal((await signIn(member)).code, 200)
  owner.is_active = false
  for (const u of [owner, member]) {
    assert.deepEqual(await signIn(u), { code: 403, body: SUSPENDED })
    assert.equal((await signIn(u, 'wrong')).code, 401, 'said only to somebody who knows the password')
  }
  // Every other way of signing in (Google, Apple, magic link, …) goes through this step.
  assert.deepEqual(await requireSecondFactor({ headers: {}, cookies: {}, socket: {} } as never, member as never), { status: 403, body: SUSPENDED })
})

test('no message goes out and no bot answers; platform messages still do', async () => {
  const { checkSendAllowed } = await import('../../lib/wa-smart-send')
  const { runInboundBots } = await import('../../lib/bot-orchestrator')
  const id = String(user({ is_active: false }).id)
  assert.deepEqual(await checkSendAllowed(id, PHONE), { allowed: false, ...SUSPENDED })
  assert.deepEqual(await checkSendAllowed(id, PHONE, { bypassLimits: true }), { allowed: true })
  db.calls.length = 0
  assert.equal(await runInboundBots({ userId: id, instance: { id: randomUUID(), user_id: id }, from: PHONE, message: 'menu' } as never), null)
  assert.deepEqual(db.calls, [], 'no bot looked at the message')
})

test('STOP is stored but not confirmed, and no contract code goes out', async () => {
  const { handleOptKeyword } = await import('../../lib/opt-out')
  const { requestCode } = await import('../../lib/crm-support/contracts')
  const from = async (is_active: boolean) => {
    const o = user({ is_active })
    const instance = { id: randomUUID(), user_id: o.id, instance_type: 'wa_web', status: 'connected' }
    const contact = { id: randomUUID(), user_id: o.id, phone: PHONE, opted_out: false }
    const contract = { id: randomUUID(), user_id: o.id, instance_id: instance.id, status: 'sent', signer_phone: PHONE, expires_at: new Date(Date.now() + 86_400_000).toISOString() }
    tables.whatsapp_instances.push(instance)
    tables.contacts.push(contact)
    tables.contracts.push(contract)
    delivered = 0
    assert.equal(await handleOptKeyword({ userId: String(o.id), instance, from: PHONE, text: 'STOP', contactId: contact.id }), 'opt_out')
    assert.equal(contact.opted_out, true)
    const stop = delivered
    const code = await requestCode(contract as never, { ip: null, user_agent: null })
    return { stop, code, codes: delivered - stop }
  }
  assert.deepEqual(await from(true), { stop: 1, code: { ok: true }, codes: 1 })
  assert.deepEqual(await from(false), { stop: 0, code: { status: 502, code: 'otp_not_delivered' }, codes: 0 })
})

test('a failed lookup stops nobody', async () => {
  const { isAccountSuspended } = await import('../../lib/account-state')
  const id = String(user({ is_active: false }).id)
  delete tables.users
  try { assert.equal(await isAccountSuspended(id), false) } finally { tables.users = users }
  assert.equal(await isAccountSuspended(id), true, 'and is not remembered')
})

test('a due campaign is refused; every campaign that waits or runs is paused with the reason', async () => {
  const owner = user()
  const mine = ['scheduled', 'running', 'draft', 'completed'].map(status => ({ id: randomUUID(), user_id: owner.id, instance_id: randomUUID(), status, meta: { offset: 3 } }))
  const other = { id: randomUUID(), user_id: user().id, status: 'scheduled', meta: null }
  const groupSend = { id: randomUUID(), user_id: owner.id, status: 'queued', error: null }
  tables.campaigns.push(...mine, other)
  tables.wa_group_sends.push(groupSend)
  owner.is_active = false
  const start = await call('campaigns/[id]', { query: { id: mine[0].id }, body: { action: 'start' }, headers: { 'x-cron-secret': process.env.CRON_SECRET } })
  assert.deepEqual(start, { code: 403, body: SUSPENDED })
  assert.deepEqual(mine.map(c => c.status), ['paused', 'paused', 'draft', 'completed'])
  assert.deepEqual(mine.map(c => c.meta), [{ offset: 3, paused_reason: 'account_suspended' }, { offset: 3, paused_reason: 'account_suspended' }, { offset: 3 }, { offset: 3 }])
  assert.deepEqual([groupSend.status, groupSend.error, other.status], ['failed', 'account_suspended', 'scheduled'])
})
