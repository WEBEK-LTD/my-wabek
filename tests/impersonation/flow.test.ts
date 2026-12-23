// Admin "Log in as user" end to end against an in-memory PostgREST:
// start → the support session in getAuthUser (claims, block list, web-only,
// audit tagging) → extend → stop (admin restored), plus expiry and revocation.
import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'

let db: FakeDb
let auth: typeof import('../../lib/auth')
let imp: typeof import('../../lib/impersonation/server')

const users: Row[] = []
const tables: Record<string, Row[]> = {
  users, plans: [{ id: 'free', name: 'Free' }], team_members: [], sub_accounts: [], api_keys: [], system_settings: [],
  auth_sessions: [], governance_settings: [], workspace_links: [], audit_events: [], system_logs: [],
  impersonation_sessions: [], notifications: [], rate_limits: [],
}

function user(p: Partial<Row> = {}): Row {
  const r = { id: randomUUID(), email: `${randomUUID().slice(0, 8)}@example.com`, name: 'Test', role: 'user', is_active: true, sub_account_of: null, token_version: 0, plan_id: 'free', deletion_requested_at: null, ...p }
  users.push(r)
  return r
}

function req(cookies: Record<string, string>, url = '/api/contacts', method = 'GET', headers: Record<string, string> = {}) {
  return { headers: { 'x-forwarded-for': '203.0.113.10', 'user-agent': 'Mozilla/5.0 Chrome/120', ...headers }, cookies, socket: {}, url, method, query: {} } as never
}

function resMock() {
  return {
    headers: {} as Record<string, unknown>,
    getHeader(k: string) { return this.headers[k] },
    setHeader(k: string, v: unknown) { this.headers[k] = v },
    cookies(): Record<string, { value: string; attrs: string }> {
      const out: Record<string, { value: string; attrs: string }> = {}
      for (const c of (this.headers['Set-Cookie'] as string[] | undefined) || []) {
        const [pair, ...attrs] = c.split('; ')
        const i = pair.indexOf('=')
        out[pair.slice(0, i)] = { value: pair.slice(i + 1), attrs: attrs.join('; ') }
      }
      return out
    },
  }
}

const tick = () => new Promise(r => setTimeout(r, 50))

async function adminSession(a: Row) {
  const res = resMock()
  const token = await auth.issueSession(res as never, a as never, { req: req({}), method: 'password' })
  const r = await auth.getAuthUser(req({ wabek_token: token }, '/api/admin/users'))
  assert.ok(r.ok)
  return { token, admin: (r as { payload: import('../../lib/auth').JWTPayload }).payload }
}

before(async () => {
  db = await startFakeDb(tables)
  process.env.NEXT_PUBLIC_SUPABASE_URL = db.url
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test'
  process.env.JWT_SECRET = 'impersonation-test-secret-0123456789abcdef'
  auth = await import('../../lib/auth')
  imp = await import('../../lib/impersonation/server')
})
after(async () => { await db.close() })

test('start: support session for the owner, its own session row, cookies, audit and notification', async () => {
  const a = user({ role: 'admin', email: 'admin@wabek.test' })
  const o = user({ email: 'owner@shop.test' })
  const { token: adminToken, admin } = await adminSession(a)
  const res = resMock()
  const out = await imp.startImpersonation(req({ wabek_token: adminToken }, '/api/admin/impersonate', 'POST'), res as never, admin, { userId: o.id, reason: 'Integration setup' })
  assert.equal(out.redirect, '/dashboard')
  assert.equal(out.account.id, o.id)
  const c = res.cookies()
  // The admin's token goes to an HttpOnly cookie only the impersonate endpoints receive.
  assert.equal(c.wabek_admin_token.value, adminToken)
  assert.match(c.wabek_admin_token.attrs, /HttpOnly/)
  assert.match(c.wabek_admin_token.attrs, /Path=\/api\/admin\/impersonate/)
  assert.match(c.wabek_admin_token.attrs, /SameSite=Strict/)
  assert.ok(!/HttpOnly/.test(c.wabek_imp.attrs), 'marker is readable (not secret)')
  assert.equal(res.headers['X-Session-Token'], undefined, 'the support token is never handed to JavaScript')
  const supportToken = c.wabek_token.value
  assert.notEqual(supportToken, adminToken)

  const claims = await auth.verifyToken(supportToken)
  assert.equal(claims?.userId, o.id)
  assert.equal(claims?.imp, a.id)
  assert.equal(claims?.imp_reason, 'Integration setup')
  assert.ok(claims?.sid)
  assert.ok((claims!.exp! - claims!.iat!) <= 3600, '60-minute token')

  const sess = tables.auth_sessions.find(s => s.id === claims!.sid)!
  assert.equal(sess.user_id, o.id)
  assert.equal(sess.method, 'support')
  assert.equal(sess.device, 'Support access by WABEK')
  const row = tables.impersonation_sessions.find(r => r.id === claims!.imp_id)!
  assert.equal(row.admin_id, a.id); assert.equal(row.account_id, o.id); assert.equal(row.reason, 'Integration setup')
  assert.ok(tables.system_logs.some(l => l.action === 'admin_impersonation_start' && l.user_id === a.id && l.resource_id === o.id))
  const ev = tables.audit_events.find(e => e.user_id === o.id && e.action === 'start')!
  assert.equal(ev.entity_type, 'impersonation'); assert.equal(ev.impersonated_by, a.id)
  assert.match(String(ev.summary), /Integration setup · 60 min/)
  assert.match(String(ev.actor_label), /admin@wabek\.test \(WABEK support\)/)
  // Setting absent → default ON.
  assert.ok(tables.notifications.some(n => n.user_id === o.id && n.code === 'support_access'))

  // ── Inside the support session ──
  const r = await auth.getAuthUser(req({ wabek_token: supportToken }))
  assert.ok(r.ok)
  if (r.ok) {
    assert.equal(r.payload.userId, o.id); assert.equal(r.payload.role, 'user')
    assert.equal(r.payload.impersonatedBy, a.id); assert.equal(r.payload.actualUserId, undefined)
  }
  // Guard rails, centrally.
  for (const [m, p] of [['PUT', '/api/settings/password'], ['GET', '/api/admin/users'], ['POST', '/api/settings/api-keys'], ['DELETE', '/api/governance/security/sessions']]) {
    const b = await auth.getAuthUser(req({ wabek_token: supportToken, wabek_lang: 'ar' }, p, m))
    assert.equal(b.ok, false, `${m} ${p}`)
    if (!b.ok) { assert.equal(b.status, 403); assert.equal(b.code, 'impersonation_blocked'); assert.match(b.error, /WABEK/) }
  }
  // requireAdmin never lets a support session through.
  const r403 = resMock() as unknown as { statusCode?: number; status(n: number): unknown; json(): unknown }
  const resAdmin = { ...r403, status(n: number) { (this as { code?: number }).code = n; return this }, json() { return this } }
  assert.equal(await auth.requireAdmin(req({ wabek_token: supportToken }, '/api/admin/impersonate/extend', 'POST'), resAdmin as never), null)
  // Web only: the same token as a bearer (app, scripts) is refused.
  const bearer = await auth.getAuthUser({ headers: { authorization: `Bearer ${supportToken}` }, cookies: {}, socket: {}, url: '/api/contacts', method: 'GET' } as never)
  assert.equal(bearer.ok, false)
  if (!bearer.ok) assert.equal(bearer.code, 'impersonation_web_only')
  // Writes are tagged in the account's audit trail.
  assert.ok((await auth.getAuthUser(req({ wabek_token: supportToken }, '/api/instances', 'POST'))).ok)
  await tick()
  const w = tables.audit_events.find(e => e.user_id === o.id && e.action === 'request')!
  assert.equal(w.summary, 'POST /api/instances'); assert.equal(w.impersonated_by, a.id)
  // Reads are not.
  assert.equal(tables.audit_events.filter(e => e.user_id === o.id && e.action === 'request').length, 1)

  // ── Stop: admin restored, session ended and revoked ──
  const sres = resMock()
  const stop = await imp.stopImpersonation(req({ wabek_token: supportToken, wabek_admin_token: adminToken }, '/api/admin/impersonate/stop', 'POST'), sres as never)
  assert.deepEqual(stop, { redirect: '/admin/users', restored: true })
  const sc = sres.cookies()
  assert.equal(sc.wabek_token.value, adminToken)
  assert.match(sc.wabek_admin_token.attrs, /Max-Age=0/)
  assert.match(sc.wabek_imp.attrs, /Max-Age=0/)
  assert.ok(tables.impersonation_sessions.find(x => x.id === claims!.imp_id)!.ended_at)
  assert.equal(tables.impersonation_sessions.find(x => x.id === claims!.imp_id)!.end_reason, 'stopped')
  const after = await auth.getAuthUser(req({ wabek_token: supportToken }))
  assert.equal(after.ok, false)
  assert.ok(tables.audit_events.some(e => e.user_id === o.id && e.action === 'stop'))
  assert.ok(tables.system_logs.some(l => l.action === 'admin_impersonation_stop' && l.resource_id === o.id))
  // The restored admin session works.
  assert.ok((await auth.getAuthUser(req({ wabek_token: adminToken }, '/api/admin/users'))).ok)
})

test('refusals go through decideStart: other admins, accounts being deleted, team members → owner', async () => {
  const a = user({ role: 'admin' })
  const { token, admin } = await adminSession(a)
  const call = (body: Record<string, unknown>) => imp.startImpersonation(req({ wabek_token: token }, '/api/admin/impersonate', 'POST'), resMock() as never, admin, body)
  const other = user({ role: 'admin' })
  await assert.rejects(call({ userId: other.id, reason: 'Fix an error' }), (e: { code?: string }) => e.code === 'target_admin')
  await assert.rejects(call({ userId: a.id, reason: 'Fix an error' }), (e: { code?: string }) => e.code === 'self')
  const leaving = user({ is_active: false, deletion_requested_at: '2026-12-01T00:00:00Z' })
  await assert.rejects(call({ userId: leaving.id, reason: 'Fix an error' }), (e: { code?: string }) => e.code === 'target_deleted')
  const o = user()
  await assert.rejects(call({ userId: o.id, reason: '' }), (e: { code?: string }) => e.code === 'invalid_reason')
  const m = user({ sub_account_of: o.id })
  const r = await call({ userId: m.id, reason: 'Support ticket #9' })
  assert.equal(r.account.id, o.id)
  assert.equal(r.via_member, true)
})

test('a suspended account: support gets in, its owner and team stay out', async () => {
  const a = user({ role: 'admin' })
  const o = user({ is_active: false })
  const m = user({ sub_account_of: o.id })
  tables.team_members.push({ id: randomUUID(), owner_id: o.id, user_id: m.id, status: 'active', role: 'admin', permissions: null })
  const { token, admin } = await adminSession(a)
  const res = resMock()
  await imp.startImpersonation(req({ wabek_token: token }, '/api/admin/impersonate', 'POST'), res as never, admin, { userId: o.id, reason: 'Why it was suspended' })
  const inside = await auth.getAuthUser(req({ wabek_token: res.cookies().wabek_token.value }))
  assert.ok(inside.ok)
  assert.equal(inside.payload.userId, o.id)
  for (const u of [o, m]) {
    const r = await auth.getAuthUser(req({ wabek_token: await auth.signToken({ userId: String(u.id), email: String(u.email), role: 'user', tv: 0 }) }))
    assert.deepEqual(r, { ok: false, status: 403, error: 'Account suspended', code: 'account_suspended' })
  }
})

test('extend: +60 min from now within the 4 h cap, needs the stored admin session', async () => {
  const a = user({ role: 'admin' })
  const o = user()
  const { token: adminToken, admin } = await adminSession(a)
  const res = resMock()
  await imp.startImpersonation(req({ wabek_token: adminToken }, '/api/admin/impersonate', 'POST'), res as never, admin, { userId: o.id, reason: 'Fix an error' })
  const first = await auth.verifyToken(res.cookies().wabek_token.value)
  // Same session, started 50 minutes ago, 10 minutes left.
  const start = Date.now() - 50 * 60_000
  const aged = await auth.signToken({ userId: String(o.id), email: String(o.email), role: 'user', tv: 0, sid: first!.sid, imp: String(a.id), imp_reason: 'Fix an error', imp_id: first!.imp_id, imp_start: Math.floor(start / 1000) }, { expiresAt: Date.now() + 10 * 60_000 })
  const r = await auth.getAuthUser(req({ wabek_token: aged }, '/api/admin/impersonate/extend', 'POST'))
  assert.ok(r.ok)
  if (!r.ok) return
  await assert.rejects(imp.extendImpersonation(req({ wabek_token: aged }, '/api/admin/impersonate/extend', 'POST'), resMock() as never, r.payload), (e: { code?: string }) => e.code === 'admin_session_missing')
  const eres = resMock()
  const out = await imp.extendImpersonation(req({ wabek_token: aged, wabek_admin_token: adminToken }, '/api/admin/impersonate/extend', 'POST'), eres as never, r.payload)
  const newExp = new Date(out.expires_at).getTime()
  assert.ok(Math.abs(newExp - (Date.now() + 60 * 60_000)) < 5_000)
  const next = await auth.verifyToken(eres.cookies().wabek_token.value)
  assert.equal(next?.sid, first!.sid); assert.equal(next?.imp_id, first!.imp_id)
  assert.ok(tables.audit_events.some(e => e.user_id === o.id && e.action === 'extend'))
  assert.equal(tables.impersonation_sessions.find(x => x.id === first!.imp_id)!.extended_count, 1)
  // At the cap: started 3h55 ago.
  const old = await auth.signToken({ userId: String(o.id), email: String(o.email), role: 'user', tv: 0, sid: first!.sid, imp: String(a.id), imp_reason: 'Fix an error', imp_id: first!.imp_id, imp_start: Math.floor((Date.now() - 235 * 60_000) / 1000) }, { expiresAt: Date.now() + 5 * 60_000 })
  const r2 = await auth.getAuthUser(req({ wabek_token: old }, '/api/admin/impersonate/extend', 'POST'))
  assert.ok(r2.ok)
  if (r2.ok) await assert.rejects(imp.extendImpersonation(req({ wabek_token: old, wabek_admin_token: adminToken }), resMock() as never, r2.payload), (e: { code?: string }) => e.code === 'cap_reached')
})

test('expiry and revocation: expired sessions are refused but still return the admin cleanly; a demoted admin loses the session', async () => {
  const a = user({ role: 'admin' })
  const o = user()
  const { token: adminToken, admin } = await adminSession(a)
  const res = resMock()
  await imp.startImpersonation(req({ wabek_token: adminToken }, '/api/admin/impersonate', 'POST'), res as never, admin, { userId: o.id, reason: 'Fix an error' })
  const live = res.cookies().wabek_token.value
  const c = await auth.verifyToken(live)
  const expired = await auth.signToken({ userId: String(o.id), email: String(o.email), role: 'user', tv: 0, sid: c!.sid, imp: String(a.id), imp_reason: 'Fix an error', imp_id: c!.imp_id, imp_start: Math.floor((Date.now() - 70 * 60_000) / 1000) }, { expiresAt: Date.now() - 10 * 60_000 })
  assert.equal((await auth.getAuthUser(req({ wabek_token: expired }))).ok, false)
  // A normal expired token never benefits from the support-session tolerance.
  assert.equal(await auth.verifyToken(await auth.signToken({ userId: String(o.id), email: String(o.email), role: 'user' }, { expiresAt: Date.now() - 1000 }), { allowExpiredSupportSession: true }), null)

  // Demoting the admin ends every support session they hold.
  a.role = 'user'
  const demoted = await auth.getAuthUser(req({ wabek_token: live }))
  assert.equal(demoted.ok, false)
  a.role = 'admin'

  const sres = resMock()
  const out = await imp.stopImpersonation(req({ wabek_token: expired, wabek_admin_token: adminToken }, '/api/admin/impersonate/stop', 'POST'), sres as never)
  assert.equal(out.restored, true)
  assert.equal(tables.impersonation_sessions.find(x => x.id === c!.imp_id)!.end_reason, 'expired')

  // No stored admin token → signed out, sent to the login page.
  const lres = resMock()
  const out2 = await imp.stopImpersonation(req({ wabek_token: live }, '/api/admin/impersonate/stop', 'POST'), lres as never)
  assert.equal(out2.restored, false)
  assert.match(out2.redirect, /^\/auth\/login/)
  assert.match(lres.cookies().wabek_token.attrs, /Max-Age=0/)
})

test('a malformed imp claim is rejected, never treated as a normal session', async () => {
  const o = user()
  const t = await auth.signToken({ userId: String(o.id), email: String(o.email), role: 'user', tv: 0 })
  assert.ok((await auth.getAuthUser(req({ wabek_token: t }))).ok)
  const { SignJWT } = await import('jose')
  const forged = await new SignJWT({ userId: o.id, email: o.email, role: 'user', tv: 0, imp: 'x' }).setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('1h')
    .sign(new TextEncoder().encode(process.env.JWT_SECRET))
  const r = await auth.getAuthUser(req({ wabek_token: forged }))
  assert.equal(r.ok, false)
})
