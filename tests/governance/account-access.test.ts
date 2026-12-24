// Who keeps access when an account or a team member is suspended, a session
// ends or an agency loses its place: requests, sign-in, API keys, single
// sign-on and notifications on phones, against an in-memory PostgREST. (What a
// suspended account sends: tests/number-health/suspended-account.test.ts.)
import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { randomUUID, createHash } from 'node:crypto'
import { startFakeDb, type FakeDb, type Row } from './fake-postgrest'

let db: FakeDb
let auth: typeof import('../../lib/auth')
let apiKeys: typeof import('../../lib/api-key-auth')
let state: typeof import('../../lib/account-state')
const mails: { to: string; subject: string; text: string }[] = []

const users: Row[] = []
const tables: Record<string, Row[]> = {
  users,
  plans: [{ id: 'biz', name: 'Business', allow_login_security: true, allow_sso: true, allow_agency_mode: true, max_linked_workspaces: -1 }],
  team_members: [], api_keys: [], wix_user_links: [], system_settings: [], system_logs: [],
  auth_sessions: [], governance_settings: [], workspace_links: [], mobile_push_tokens: [],
}
const SUSPENDED = { error: 'Account suspended', code: 'account_suspended' }

function user(p: Partial<Row> = {}): Row {
  const r = { id: randomUUID(), email: `${randomUUID().slice(0, 8)}@example.com`, role: 'user', is_active: true, is_verified: true, sub_account_of: null, token_version: 0, plan_id: 'biz', otp_mode: 'disabled', ...p }
  users.push(r)
  return r
}
function member(owner: Row, role = 'agent', p: Partial<Row> = {}): { m: Row; link: Row } {
  const m = user({ sub_account_of: owner.id, ...p })
  const link = { id: randomUUID(), owner_id: owner.id, user_id: m.id, status: 'active', role, permissions: null }
  tables.team_members.push(link)
  return { m, link }
}
function agencyLink(agency: Row, client: Row, role: string): Row {
  const link = { id: randomUUID(), agency_id: agency.id, client_id: client.id, status: 'active', role, permissions: null }
  tables.workspace_links.push(link)
  return link
}
function apiKey(owner: Row, creator: Row): { key: string; row: Row } {
  const key = `wbk_${randomUUID().replace(/-/g, '')}`
  const row = { id: randomUUID(), user_id: owner.id, key_hash: createHash('sha256').update(key).digest('hex'), is_active: true, permissions: null, created_by: creator.id }
  tables.api_keys.push(row)
  return { key, row }
}
const phoneToken = () => randomUUID().replace(/-/g, '').repeat(2)
const tokens = () => tables.mobile_push_tokens.map(r => r.token)

const sign = (u: Row, extra: Record<string, unknown> = {}) =>
  auth.signToken({ userId: String(u.id), email: String(u.email), role: 'user', tv: Number(u.token_version), ...extra } as never)
const req = (token: string | null, p: Record<string, unknown> = {}) =>
  ({ headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), 'x-forwarded-for': '203.0.113.10' }, cookies: {}, socket: {}, url: '/api/test', method: 'GET', query: {}, body: {}, ...p }) as never
const resMock = () => ({
  code: 200, body: null as unknown, headers: {} as Record<string, unknown>,
  getHeader(k: string) { return this.headers[k] }, setHeader(k: string, v: unknown) { this.headers[k] = v; return this },
  status(n: number) { this.code = n; return this }, json(b: unknown) { this.body = b; return this },
})
async function call(route: string, token: string | null, p: Record<string, unknown>) {
  const res = resMock()
  await (await import(`../../pages/api/${route}`)).default(req(token, p), res)
  return { code: res.code, body: res.body as Record<string, unknown> }
}
const worksWithKey = async (key: string) => !!(await apiKeys.lookupApiKey(key))

before(async () => {
  createRequire(import.meta.url)('nodemailer').createTransport = () => ({ sendMail: async (m: (typeof mails)[number]) => { mails.push(m) } })
  db = await startFakeDb(tables)
  Object.assign(process.env, {
    NEXT_PUBLIC_SUPABASE_URL: db.url, SUPABASE_SERVICE_ROLE_KEY: 'service-role-test', JWT_SECRET: 'governance-test-secret-0123456789abcdef',
    SMTP_HOST: 'smtp.example.com',
  })
  auth = await import('../../lib/auth')
  apiKeys = await import('../../lib/api-key-auth')
  state = await import('../../lib/account-state')
})
after(async () => { await db.close() })

test('a suspended account: its team gets the owner\'s answer on every request and at sign-in', async () => {
  const o = user()
  const { m } = member(o)
  const { signInGuard } = await import('../../lib/governance/login-guard')
  assert.equal((await auth.getAuthUser(req(await sign(m)))).ok, true)
  assert.equal(await signInGuard(req(null), m as never), null)
  o.is_active = false
  for (const u of [o, m]) assert.deepEqual(await auth.getAuthUser(req(await sign(u))), { ok: false, status: 403, ...SUSPENDED })
  for (const method of ['password', 'sso'] as const) assert.deepEqual(await signInGuard(req(null), m as never, method), { status: 403, body: SUSPENDED })
})

test('a suspended team member is told why, on every request and at sign-in, until the owner lets them back in', async () => {
  const o = user()
  const { m, link } = member(o)
  const { signInGuard } = await import('../../lib/governance/login-guard')
  const ENDED = { error: 'Team access revoked', code: 'team_access_revoked' }
  link.status = 'suspended'
  assert.deepEqual(await auth.getAuthUser(req(await sign(m))), { ok: false, status: 403, ...ENDED })
  for (const method of ['password', 'sso'] as const) assert.deepEqual(await signInGuard(req(null), m as never, method), { status: 403, body: ENDED })
  assert.equal(await signInGuard(req(null), o as never), null)
  link.status = 'active'
  assert.equal(await signInGuard(req(null), m as never), null)
})

test('API keys rest while the member who made them is suspended', async () => {
  const o = user()
  const { m, link } = member(o)
  const [own, theirs] = [apiKey(o, o), apiKey(o, m)]
  link.status = 'suspended'
  assert.deepEqual([await worksWithKey(own.key), await worksWithKey(theirs.key)], [true, false])
  link.status = 'active'
  assert.equal(await worksWithKey(theirs.key), true)
  o.is_active = false
  assert.deepEqual([await worksWithKey(own.key), await worksWithKey(theirs.key)], [false, false])
})

test('an agency\'s API keys end with its access; the client\'s own stay', async () => {
  const ws = await import('../../lib/governance/workspaces')
  const [agency, client] = [user(), user()]
  const own = apiKey(client, client)
  const link = agencyLink(agency, client, 'agent')
  const first = apiKey(client, agency)
  await ws.setLinkRole(String(client.id), String(link.id), 'admin')
  assert.equal(await worksWithKey(first.key), true, 'more access')
  await ws.setLinkRole(String(client.id), String(link.id), 'viewer')
  assert.equal(await worksWithKey(first.key), false, 'less access')
  const second = apiKey(client, agency)
  const invite = { id: randomUUID(), agency_id: agency.id, client_id: null, invite_email: client.email, status: 'pending', role: 'viewer' }
  tables.workspace_links.push(invite)
  await ws.acceptInvite(String(client.id), { id: invite.id }, 'admin')
  assert.equal(await worksWithKey(second.key), false, 'link replaced')
  const third = apiKey(client, agency)
  await ws.endLink(String(client.id), invite.id)
  assert.equal(await worksWithKey(third.key), false, 'access ended')
  assert.equal(await worksWithKey(own.key), true)
})

test('notifications end with the session, the person or the account they belong to', async () => {
  const o = user()
  const { m } = member(o)
  const phone = async (u: Row, method = 'password') => {
    const session = await auth.issueSession(resMock() as never, u as never, { req: req(null), method })
    const token = phoneToken()
    assert.equal((await call('mobile/push-token', session, { method: 'POST', body: { token, provider: 'apns', platform: 'ios' } })).code, 200)
    return { token, sid: (await auth.verifyToken(session))?.sid, session }
  }
  const old = (u: Row) => {
    const token = phoneToken()
    tables.mobile_push_tokens.push({ token, provider: 'apns', user_id: o.id, actual_user_id: u === o ? null : u.id })
    return token
  }
  const [lost, kept, his] = [await phone(o), await phone(o), await phone(m)]
  const registeredBefore = old(o)
  const end = (session: string, body: unknown) => call('governance/security/sessions', session, { method: 'DELETE', body })

  assert.equal((await end(kept.session, { id: lost.sid })).code, 200)
  assert.deepEqual(tokens(), [kept.token, his.token, registeredBefore])
  assert.equal((await end(kept.session, { all_others: true })).code, 200)
  assert.deepEqual(tokens(), [kept.token, his.token], 'phones that never told their session go too')

  const his2 = old(m)
  await auth.bumpTokenVersion(String(o.id))
  assert.deepEqual(tokens(), [his.token, his2], 'password change, log out everywhere')
  await auth.bumpTokenVersion(String(m.id))
  assert.deepEqual(tokens(), [])

  await phone(m)
  old(o)
  await state.stopSuspendedAccount(String(o.id))
  assert.deepEqual(tokens(), [], 'suspended account')
})

test('the app takes its phone off the list after its session has ended', async () => {
  const token = phoneToken()
  tables.mobile_push_tokens.push({ token, provider: 'apns', user_id: randomUUID() })
  assert.equal((await call('mobile/push-token', null, { method: 'PUT', body: { token, locale: 'ar' } })).code, 401)
  assert.equal((await call('mobile/push-token', null, { method: 'DELETE', body: { token } })).code, 200)
  assert.deepEqual(tokens(), [])
})

test('the notification switches survive a new registration of the same phone', async () => {
  const o = user(), other = user()
  const token = phoneToken()
  const send = async (u: Row, method: string, body: Row) => assert.equal((await call('mobile/push-token', await sign(u), { method, body: { token, provider: 'apns', platform: 'ios', ...body } })).code, 200)
  const prefs = () => tables.mobile_push_tokens.find(t => t.token === token)!.prefs
  await send(o, 'POST', {})
  assert.deepEqual(prefs(), { messages: true, numbers: true, campaigns: true })
  await send(o, 'PUT', { prefs: { messages: false } })
  await send(o, 'POST', {}) // app 1.1.0: sends none
  assert.deepEqual(prefs(), { messages: false, numbers: true, campaigns: true })
  await send(o, 'POST', { prefs: { campaigns: false } })
  assert.deepEqual(prefs(), { messages: false, numbers: true, campaigns: false })
  await send(other, 'POST', {})
  assert.deepEqual(prefs(), { messages: true, numbers: true, campaigns: true }, 'another person on this phone starts fresh')
})

test('single sign-on: only the owner in person sets the identity provider, and hears of it', async () => {
  const o = user({ language: 'en' })
  const { m: admin } = member(o, 'admin')
  const agency = user()
  agencyLink(agency, o, 'admin')
  const put = async (u: Row, body: unknown, claims = {}) => call('governance/security/sso', await sign(u, claims), { method: 'PUT', body })
  const theirs = { sso_provider: 'oidc', issuer: 'https://id.attacker.example', sso_client_id: 'x', client_secret: 'y', sso_domains: '' }

  for (const [who, claims] of [[admin, {}], [agency, { ws: o.id }]] as const) {
    for (const [field, value] of Object.entries(theirs)) {
      const r = await put(who, { [field]: value }, claims)
      assert.deepEqual([r.code, r.body.code], [403, 'member_forbidden'], field)
    }
  }
  assert.equal(tables.governance_settings.length, 0)

  const mine = { sso_provider: 'oidc', issuer: 'https://id.example.com', sso_client_id: 'client', client_secret: 'secret', sso_domains: 'example.com' }
  const saved = await put(o, mine)
  assert.equal(saved.code, 200)
  assert.equal(JSON.stringify(saved.body).includes('secret_enc'), false)
  assert.deepEqual(mails.map(x => x.to), [o.email])
  assert.match(mails[0].text, /https:\/\/id\.example\.com/)

  // The switches stay with the admins, and are no change of the provider.
  assert.equal((await put(admin, { sso_enabled: true })).code, 200)
  assert.equal(tables.governance_settings[0].sso_enabled, true)
  assert.equal(mails.length, 1)
})
