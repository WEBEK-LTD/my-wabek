// Auth paths BEFORE migration 240 (governance tables missing): everything
// must behave exactly as before governance existed. End to end through
// lib/auth.ts getAuthUser, the sign-in guard used by lib/auth-flows.ts and
// lib/api-key-auth.ts against an in-memory PostgREST.
import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID, createHash } from 'node:crypto'
import { startFakeDb, type FakeDb, type Row } from './fake-postgrest'

let db: FakeDb
let auth: typeof import('../../lib/auth')
let apiKeys: typeof import('../../lib/api-key-auth')
let scope: typeof import('../../lib/governance/scope')

const plans: Row[] = [
  { id: 'free', name: 'Free' },
  { id: 'biz', name: 'Business', allow_login_security: true, allow_record_scopes: true, allow_agency_mode: true, allow_audit_log: true },
]
const users: Row[] = []
const tables: Record<string, Row[]> = {
  users, plans, team_members: [], sub_accounts: [], api_keys: [], system_settings: [],
}

function user(p: Partial<Row> = {}): Row {
  const r = { id: randomUUID(), email: `${randomUUID().slice(0, 8)}@example.com`, role: 'user', is_active: true, sub_account_of: null, token_version: 0, plan_id: 'biz', otp_mode: 'disabled', ...p }
  users.push(r)
  return r
}

function req(token: string | null, ip = '203.0.113.10', extra: Record<string, string> = {}) {
  return { headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), 'x-forwarded-for': ip, ...extra }, cookies: {}, socket: {}, url: '/api/test', method: 'GET' } as never
}

async function sign(u: Row, extra: Record<string, unknown> = {}) {
  return auth.signToken({ userId: String(u.id), email: String(u.email), role: 'user', tv: 0, ...extra } as never)
}

before(async () => {
  db = await startFakeDb(tables)
  process.env.NEXT_PUBLIC_SUPABASE_URL = db.url
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test'
  process.env.JWT_SECRET = 'governance-test-secret-0123456789abcdef'
  auth = await import('../../lib/auth')
  apiKeys = await import('../../lib/api-key-auth')
  scope = await import('../../lib/governance/scope')
})
after(async () => { await db.close() })

// ── Before migration 240 (governance tables missing) ───────────────────────
test('without governance tables: owner token works exactly as before', async () => {
  const o = user()
  const t = await sign(o)
  const r = await auth.getAuthUser(req(t))
  assert.equal(r.ok, true)
  if (r.ok) {
    assert.equal(r.payload.userId, o.id)
    assert.equal(r.payload.actualUserId, undefined)
    assert.equal(r.payload.sid, undefined)
  }
})

test('without governance tables: a token with an unknown sid still works (fail open)', async () => {
  const o = user()
  const r = await auth.getAuthUser(req(await sign(o, { sid: randomUUID() })))
  assert.equal(r.ok, true)
})

test('signToken only adds sid / ws when given (older token shape unchanged)', async () => {
  const o = user()
  const plain = await auth.verifyToken(await sign(o))
  assert.ok(plain && !('sid' in plain) && !('ws' in plain))
  const sid = randomUUID()
  const withSid = await auth.verifyToken(await sign(o, { sid, ws: undefined }))
  assert.equal(withSid?.sid, sid)
})

test('team member is mapped to the owner, as before', async () => {
  const o = user()
  const m = user({ sub_account_of: o.id })
  tables.team_members.push({ id: randomUUID(), owner_id: o.id, user_id: m.id, status: 'active', role: 'agent', permissions: null })
  const r = await auth.getAuthUser(req(await sign(m)))
  assert.equal(r.ok, true)
  if (r.ok) { assert.equal(r.payload.userId, o.id); assert.equal(r.payload.actualUserId, m.id); assert.equal(r.payload.memberRole, 'agent') }
})

test('record scope is "all" for everyone while governance is not configured', async () => {
  const o = user()
  const m = user({ sub_account_of: o.id })
  const s = await scope.recordScopeFor({ userId: String(o.id), actualUserId: String(m.id), memberRole: 'agent' })
  assert.deepEqual(s, { mode: 'all' })
})

test('without governance tables: API keys, sign-in guard and 2FA mode are unchanged', async () => {
  const o = user()
  const m = user({ sub_account_of: o.id })
  tables.team_members.push({ id: randomUUID(), owner_id: o.id, user_id: m.id, status: 'active', role: 'agent', permissions: null })
  const key = 'wbk_' + 'b'.repeat(64)
  tables.api_keys.push({ id: randomUUID(), user_id: o.id, key_hash: createHash('sha256').update(key).digest('hex'), is_active: true, permissions: null, created_by: o.id })
  const a = await apiKeys.authenticateApiKey(req(null, '192.0.2.1', { 'x-api-key': key }))
  assert.equal(a?.userId, o.id)
  const lg = await import('../../lib/governance/login-guard')
  assert.equal(await lg.signInGuard(req(null), { id: String(m.id), sub_account_of: String(o.id) }), null)
  assert.equal(await lg.effectiveOtpMode({ id: String(m.id), sub_account_of: String(o.id), otp_mode: 'disabled' }), 'disabled')
  assert.equal(await lg.effectiveOtpMode({ id: String(m.id), sub_account_of: String(o.id), otp_mode: 'new_device' }), 'new_device')
})

test('without governance tables: issueSession still issues a working token (no sid)', async () => {
  const o = user()
  const res = { headers: {} as Record<string, unknown>, getHeader(k: string) { return this.headers[k] }, setHeader(k: string, v: unknown) { this.headers[k] = v } }
  const token = await auth.issueSession(res as never, o as never, { req: req(null) })
  const claims = await auth.verifyToken(token)
  assert.equal(claims?.sid, undefined)
  assert.ok(String(res.headers['Set-Cookie']).includes('wabek_token='))
  assert.equal((await auth.getAuthUser(req(token))).ok, true)
})
