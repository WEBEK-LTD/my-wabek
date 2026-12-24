// Auth paths changed by governance (#99 #101 #105) with migration 240
// applied, end to end through
// lib/auth.ts getAuthUser, the sign-in guard used by lib/auth-flows.ts and
// lib/api-key-auth.ts against
// an in-memory PostgREST. auth-compat.test.ts checks the same paths before
// the migration (nothing may change).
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
  // Migration 240 applied:
  auth_sessions: [], governance_settings: [], workspace_links: [], governance_member_scopes: [], governance_teams: [],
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

// ── With migration 240 ───────────────────────────────────────────────────────
test('with governance tables: sessions are recorded and can be revoked', async () => {
  const o = user()
  const res = { headers: {} as Record<string, unknown>, getHeader(k: string) { return this.headers[k] }, setHeader(k: string, v: unknown) { this.headers[k] = v } }
  const token = await auth.issueSession(res as never, o as never, { req: req(null), method: 'password' })
  const claims = await auth.verifyToken(token)
  assert.ok(claims?.sid, 'new sessions carry a sid')
  assert.equal(tables.auth_sessions.length, 1)
  assert.equal((await auth.getAuthUser(req(token))).ok, true)
  // Revoke → rejected (state cache is per sid; this sid was cached as active, so clear by revoking via the module).
  const sessions = await import('../../lib/governance/sessions')
  await sessions.revokeSessions({ ids: [String(claims!.sid)], userId: String(o.id), by: String(o.id) })
  const r = await auth.getAuthUser(req(token))
  assert.equal(r.ok, false)
  if (!r.ok) { assert.equal(r.status, 401); assert.equal(r.code, 'session_revoked') }
  // Tokens without a sid are not affected.
  assert.equal((await auth.getAuthUser(req(await sign(o)))).ok, true)
})

test('bumpTokenVersion also ends every listed session', async () => {
  const o = user()
  const res = { headers: {} as Record<string, unknown>, getHeader(k: string) { return this.headers[k] }, setHeader(k: string, v: unknown) { this.headers[k] = v } }
  await auth.issueSession(res as never, o as never, { req: req(null) })
  await auth.bumpTokenVersion(String(o.id))
  const left = tables.auth_sessions.filter(s => s.user_id === o.id && !s.revoked_at)
  assert.equal(left.length, 0)
})

test('IP allow-list: members outside are refused, the exempt owner passes, off = no effect', async () => {
  const o = user()
  const m = user({ sub_account_of: o.id })
  tables.team_members.push({ id: randomUUID(), owner_id: o.id, user_id: m.id, status: 'active', role: 'agent', permissions: null })
  tables.governance_settings.push({ user_id: o.id, ip_allowlist_enabled: true, ip_allowlist: ['198.51.100.0/24'], ip_owner_exempt: true, ip_allowlist_api: false })
  const out = await auth.getAuthUser(req(await sign(m), '203.0.113.10'))
  assert.equal(out.ok, false)
  if (!out.ok) assert.equal(out.code, 'ip_not_allowed')
  assert.equal((await auth.getAuthUser(req(await sign(m), '198.51.100.7'))).ok, true)
  assert.equal((await auth.getAuthUser(req(await sign(o), '203.0.113.10'))).ok, true, 'owner exempt')
  // Sign-in guard says the same before any code is sent.
  const g = await (await import('../../lib/governance/login-guard')).signInGuard(req(null, '203.0.113.10'), { id: String(m.id), sub_account_of: String(o.id) })
  assert.equal(g?.status, 403)
  assert.equal(g?.body.code, 'ip_not_allowed')
})

test('IP allow-list is ignored when the plan does not include login security', async () => {
  const o = user({ plan_id: 'free' })
  const m = user({ sub_account_of: o.id, plan_id: 'free' })
  tables.team_members.push({ id: randomUUID(), owner_id: o.id, user_id: m.id, status: 'active', role: 'agent', permissions: null })
  tables.governance_settings.push({ user_id: o.id, ip_allowlist_enabled: true, ip_allowlist: ['198.51.100.0/24'], ip_owner_exempt: true })
  assert.equal((await auth.getAuthUser(req(await sign(m), '203.0.113.10'))).ok, true)
})

test('API keys: the IP list applies only when the owner extends it to the API', async () => {
  const o = user()
  const key = 'wbk_' + 'a'.repeat(64)
  tables.api_keys.push({ id: randomUUID(), user_id: o.id, key_hash: createHash('sha256').update(key).digest('hex'), is_active: true, permissions: null, created_by: o.id })
  const s: Row = { user_id: o.id, ip_allowlist_enabled: true, ip_allowlist: ['198.51.100.0/24'], ip_owner_exempt: true, ip_allowlist_api: false }
  tables.governance_settings.push(s)
  const call = (ip: string) => apiKeys.authenticateApiKey(req(null, ip, { 'x-api-key': key }))
  assert.ok(await call('203.0.113.10'), 'not applied to the API → works from anywhere')
  s.ip_allowlist_api = true
  ;(await import('../../lib/governance/settings')).forgetGov(String(o.id))
  assert.equal(await call('203.0.113.10'), null)
  assert.ok(await call('198.51.100.20'))
})

test('2FA enforcement: members without 2FA get "new device" codes; owners and opted-in members unchanged', async () => {
  const o = user()
  const m = user({ sub_account_of: o.id })
  tables.governance_settings.push({ user_id: o.id, enforce_2fa_members: true })
  const lg = await import('../../lib/governance/login-guard')
  assert.equal(await lg.effectiveOtpMode({ id: String(m.id), sub_account_of: String(o.id), otp_mode: 'disabled' }), 'new_device')
  assert.equal(await lg.effectiveOtpMode({ id: String(m.id), sub_account_of: String(o.id), otp_mode: 'always' }), 'always')
  assert.equal(await lg.effectiveOtpMode({ id: String(o.id), sub_account_of: null, otp_mode: 'disabled' }), 'disabled')
  const o2 = user()
  const m2 = user({ sub_account_of: o2.id })
  assert.equal(await lg.effectiveOtpMode({ id: String(m2.id), sub_account_of: String(o2.id), otp_mode: 'disabled' }), 'disabled', 'not enforced → unchanged')
})

test('SSO required: members are refused password sign-in, owners never', async () => {
  const o = user()
  const m = user({ sub_account_of: o.id })
  tables.team_members.push({ id: randomUUID(), owner_id: o.id, user_id: m.id, status: 'active', role: 'agent', permissions: null })
  tables.governance_settings.push({ user_id: o.id, sso_enabled: true, sso_enforced: true })
  const plansBiz = plans.find(p => p.id === 'biz')!
  plansBiz.allow_sso = true
  const lg = await import('../../lib/governance/login-guard')
  const g = await lg.signInGuard(req(null), { id: String(m.id), sub_account_of: String(o.id) })
  assert.equal(g?.body.code, 'sso_required')
  assert.equal(await lg.signInGuard(req(null), { id: String(o.id), sub_account_of: null }), null)
  assert.equal(await lg.signInGuard(req(null), { id: String(m.id), sub_account_of: String(o.id) }, 'sso'), null)
})

test('agency workspace: an active link maps the session into the client; no link → own account', async () => {
  const agency = user()
  const client = user()
  const t = await sign(agency, { ws: client.id })
  let r = await auth.getAuthUser(req(t))
  assert.equal(r.ok, true)
  if (r.ok) { assert.equal(r.payload.userId, agency.id, 'no link → own account'); assert.equal(r.payload.ws, undefined) }
  tables.workspace_links.push({ id: randomUUID(), agency_id: agency.id, client_id: client.id, status: 'active', role: 'agent', permissions: null })
  ;(await import('../../lib/governance/guard')).forgetWorkspaceAccess(String(agency.id), String(client.id))
  r = await auth.getAuthUser(req(t))
  assert.equal(r.ok, true)
  if (r.ok) {
    assert.equal(r.payload.userId, client.id)
    assert.equal(r.payload.actualUserId, agency.id)
    assert.equal(r.payload.memberRole, 'agent')
    assert.equal(r.payload.ws, client.id)
    assert.equal(auth.memberCan(r.payload, 'billing', 'POST'), false, 'agency acts like a member: no owner-only writes')
  }
  // A team member's token can never use ws.
  const m = user({ sub_account_of: client.id })
  tables.team_members.push({ id: randomUUID(), owner_id: client.id, user_id: m.id, status: 'active', role: 'viewer', permissions: null })
  const mr = await auth.getAuthUser(req(await sign(m, { ws: agency.id })))
  assert.equal(mr.ok, true)
  if (mr.ok) assert.equal(mr.payload.userId, client.id)
})

test('record scopes: "own" member sees only their records; admins and owners all', async () => {
  const o = user()
  const m = user({ sub_account_of: o.id })
  const lead = user({ sub_account_of: o.id })
  tables.governance_settings.push({ user_id: o.id, record_scopes_enabled: true, default_scope_agent: 'own', default_scope_viewer: 'own' })
  let s = await scope.recordScopeFor({ userId: String(o.id), actualUserId: String(m.id), memberRole: 'agent' })
  assert.deepEqual(s, { mode: 'members', level: 'own', memberIds: [String(m.id)] })
  assert.deepEqual(await scope.recordScopeFor({ userId: String(o.id), actualUserId: String(m.id), memberRole: 'admin' }), { mode: 'all' })
  assert.deepEqual(await scope.recordScopeFor({ userId: String(o.id) }), { mode: 'all' })
  // Team scope via an explicit choice.
  const teamId = randomUUID()
  tables.governance_member_scopes.push({ user_id: o.id, member_id: lead.id, scope: 'team' })
  tables.governance_teams.push({ id: teamId, user_id: o.id, lead_id: lead.id, governance_team_members: [{ member_id: m.id }] })
  s = await scope.recordScopeFor({ userId: String(o.id), actualUserId: String(lead.id), memberRole: 'agent' })
  assert.equal(s.mode, 'members')
  if (s.mode === 'members') assert.deepEqual(new Set(s.memberIds), new Set([String(lead.id), String(m.id)]))
})
