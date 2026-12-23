// Sign-up again for an address nobody confirmed, where two-step codes go, sessions.
// Run: node scripts/run-ts-tests.mjs tests/sign-in
import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'

const A = '11111111-1111-4111-8111-111111111111', B = '22222222-2222-4222-8222-222222222222', C = '33333333-3333-4333-8333-333333333333'
const tables: Record<string, Row[]> = {}
let db: FakeDb
let auth: typeof import('../../lib/auth')
const mails: { to: string; text: string }[] = []
const wa: string[] = []
const reset = () => {
  for (const k of ['users', 'otp_pending', 'system_settings', 'system_logs', 'rate_limits', 'plans', 'auth_sessions', 'notifications', 'trusted_devices', 'team_members', 'workspace_links', 'push_tokens', 'email_templates', 'account_governance', 'governance_settings', 'reseller_invites', 'reseller_profiles', 'reseller_referrals', 'affiliates']) tables[k] = []
  mails.length = 0; wa.length = 0
}
const call = async (path: string, body: unknown, o: { method?: string; token?: string; cookies?: Row } = {}) => {
  // Defaults of the real table.
  for (const p of tables.otp_pending) { p.is_used ??= false; p.attempts ??= 0; p.attempt_id ??= null }
  const handler = (await import(`../../pages/api/${path}`)).default
  const out = { status: 200, body: {} as Record<string, any>, headers: {} as Record<string, unknown> }
  const res = {
    status(s: number) { out.status = s; return res }, json(b: Record<string, any>) { out.body = b; return res }, end() { return res }, redirect() { return res },
    setHeader(k: string, v: unknown) { out.headers[k.toLowerCase()] = v; return res }, getHeader(k: string) { return out.headers[k.toLowerCase()] },
  }
  await handler({ method: o.method || 'POST', url: `/api/${path}`, query: {}, body, cookies: o.cookies || {}, headers: { ...(o.token ? { authorization: `Bearer ${o.token}` } : {}), 'x-forwarded-for': `10.0.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` }, socket: {} }, res)
  return out
}
const code = () => mails.at(-1)!.text.match(/\b\d{6}\b/)![0]
const signUp = (password: string, more: Row = {}) => call('auth/register', { email: 'sara@shop.test', password, name: 'Sara', phone: '', ...more })
const enter = (userId: string, otp: string) => call('auth/verify-otp', { userId, otp, purpose: 'registration' })

before(async () => {
  reset()
  db = await startFakeDb(tables, { or: true })
  Object.assign(process.env, { NEXT_PUBLIC_SUPABASE_URL: db.url, SUPABASE_SERVICE_ROLE_KEY: 'k', JWT_SECRET: 'x'.repeat(40) })
  auth = await import('../../lib/auth')
  Object.defineProperty(await import('../../lib/email'), 'sendEmail', { value: async (m: { to: string; text: string }) => { mails.push(m); return true } })
  Object.defineProperty(await import('../../lib/otp-template'), 'sendOtpTemplate', { value: async () => ({ sent: true, attempts: [] }) })
  Object.defineProperty(await import('../../lib/wa-smart-send'), 'smartSendWAWeb', { value: async (p: { to: string }) => { wa.push(p.to); return { messageId: '1' } } })
  Object.defineProperty(await import('../../lib/platform-growth/hooks'), 'onSignup', { value: async () => {} })
})
after(() => db.close())
beforeEach(reset)

test('signing up again with another password: this code works and sets this password', async () => {
  const first = await signUp('first-password', { phone: '+966500000009', timezone: 'Asia/Riyadh' })
  assert.equal(first.status, 201)
  assert.equal(tables.users[0].timezone, 'Asia/Riyadh')
  const firstCode = code()
  const again = await signUp('second-password', { name: 'Sara B', timezone: 'nowhere' })
  assert.equal(again.status, 201)
  assert.notEqual(again.body.userId, first.body.userId)
  assert.equal(again.body.codeSent, true)
  const secondCode = code()
  // The first code does not open the second attempt, and nothing changed yet.
  if (firstCode !== secondCode) assert.equal((await enter(again.body.userId, firstCode)).status, 400)
  assert.equal(await auth.comparePassword('first-password', tables.users[0].password_hash as string), true)
  // "Send again" keeps the attempt.
  assert.equal((await call('auth/resend-otp', { userId: again.body.userId })).body.codeSent, true)
  const ok = await enter(again.body.userId, code())
  assert.equal(ok.status, 200)
  const u = tables.users[0]
  assert.equal(tables.users.length, 1)
  assert.deepEqual([u.is_verified, u.name, u.phone], [true, 'Sara B', null])
  assert.equal(await auth.comparePassword('second-password', u.password_hash as string), true)
  // The first person's code is dead.
  assert.equal((await enter(first.body.userId, firstCode)).status, 400)
})

test('a confirmed account: the same answer, no code, nothing changed', async () => {
  tables.users = [{ id: A, email: 'sara@shop.test', name: 'Sara', role: 'user', password_hash: await auth.hashPassword('right-password'), is_verified: true, is_active: true }]
  const before = JSON.stringify(tables.users)
  const r = await signUp('other-password')
  assert.deepEqual([r.status, Object.keys(r.body).sort().join(), r.body.codeSent], [201, 'codeSent,email,message,method,requiresVerification,success,userId', true])
  assert.equal(tables.otp_pending.length, 0)
  assert.equal(mails.some(m => /\b\d{6}\b/.test(m.text)), false)
  assert.equal((await enter(r.body.userId, '123456')).status, 400)
  assert.equal(JSON.stringify(tables.users), before)
})

test('an address confirmed in the meantime keeps its password', async () => {
  const first = await signUp('first-password'); const c1 = code()
  const again = await signUp('second-password')
  const c2 = code()
  // As if both codes were entered at once: the second one arrives after the confirmation.
  tables.otp_pending.forEach(p => { if (p.attempt_id) p.keep = true })
  assert.equal((await enter(first.body.userId, c1)).status, 200)
  tables.otp_pending.forEach(p => { if (p.keep) p.is_used = false })
  assert.equal((await enter(again.body.userId, c2)).status, 400)
  assert.equal(await auth.comparePassword('first-password', tables.users[0].password_hash as string), true)
})

test('at most 10 e-mails an hour for one address, whatever is typed', async () => {
  const email = 'ali@shop.test' // the limit counts for one address
  await signUp('first-password', { email })
  const n = mails.length
  let last
  for (let i = 0; i < 12; i++) last = await signUp(`password-${i}-x`, { email })
  assert.equal(mails.length - n, 10)
  assert.equal(last!.body.codeSent, false)
})

test('sign-in codes go to WhatsApp only for a proven number, or by email when asked', async () => {
  const settings = (await import('../../lib/settings'))
  Object.defineProperty(settings, 'getSetting', { value: async (k: string, d: unknown) => (k === 'otp_instance_id' ? B : d) })
  tables.whatsapp_instances = [{ id: B, user_id: C, status: 'connected', instance_type: 'wa_web' }]
  const u: Row = { id: A, email: 'sara@shop.test', name: 'Sara', role: 'user', password_hash: await auth.hashPassword('right-password'), is_verified: true, is_active: true, phone: '+966500000001', otp_mode: 'always' }
  tables.users = [u]
  const login = (more: Row = {}) => call('auth/login', { email: 'sara@shop.test', password: 'right-password', ...more })
  assert.equal((await login()).body.method, 'email')
  u.phone_verified = '+966500000001'
  assert.equal((await login()).body.method, 'whatsapp')
  assert.equal((await login({ code_by: 'email' })).body.method, 'email')
  u.phone = '+966500000002'
  assert.equal((await login()).body.method, 'email')
  assert.equal(wa.length, 1)
  // Proving the number that is already there.
  const token = await auth.signToken({ userId: A, email: 'sara@shop.test', role: 'user', tv: 0 })
  const put = (b: Row) => call('settings/profile', b, { method: 'PUT', token })
  assert.equal((await put({ phone: u.phone })).body.phone, 'unchanged')
  assert.equal((await put({ phone: u.phone, verify_phone: true })).status, 202)
  assert.equal(u.phone_verified, '+966500000001')
  const otp = await (await import('../../lib/otp')).createPendingOtp({ userId: A, phone: u.phone as string, purpose: 'phone_change', expiryMinutes: 5 })
  assert.equal((await put({ phone: u.phone, verify_phone: true, phone_otp: otp })).body.phone, 'updated')
  assert.equal(tables.users[0].phone_verified, '+966500000002')
})

test('a member who changes the password keeps their session in the account; agencies are named', async () => {
  const perms = await import('../../lib/governance/audit')
  Object.defineProperty(perms, 'govPlanOf', { value: async () => ({ allow_login_security: true }) })
  tables.users = [
    { id: A, email: 'owner@shop.test', name: 'Owner', role: 'user', is_active: true },
    { id: B, email: 'member@shop.test', name: 'Member', role: 'user', is_active: true, sub_account_of: A, password_hash: await auth.hashPassword('old-password') },
    { id: C, email: 'agency@x.test', name: 'Agency', role: 'user', is_active: true },
  ]
  tables.team_members = [{ id: 't', owner_id: A, user_id: B, name: 'Member', email: 'member@shop.test', role: 'agent', status: 'active' }]
  tables.workspace_links = [{ id: 'w', client_id: A, agency_id: C, status: 'active', role: 'admin' }]
  const member = await auth.signToken({ userId: B, email: 'member@shop.test', role: 'user', tv: 0 })
  const r = await call('settings/password', { current_password: 'old-password', new_password: 'new-password' }, { method: 'PUT', token: member })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  const at = new Date(Date.now() + 86400_000).toISOString()
  tables.auth_sessions.push({ id: '44444444-4444-4444-8444-444444444444', user_id: C, account_id: A, method: 'workspace', expires_at: at, last_seen_at: at, revoked_at: null })
  tables.auth_sessions.forEach(s => { s.revoked_at ??= null })
  const owner = await auth.signToken({ userId: A, email: 'owner@shop.test', role: 'user', tv: 0 })
  const list = await call('governance/security/sessions', {}, { method: 'GET', token: owner })
  assert.deepEqual(list.body.team.map((s: any) => [s.person?.name, s.person?.role]).sort(), [['Agency', 'agency'], ['Member', 'agent']])
  assert.equal((await call('governance/security/sessions', { member_id: C }, { method: 'DELETE', token: owner })).body.revoked, 1)
})

const U = (n: number) => `44444444-4444-4444-8444-00000000000${n}`
test('accounts made by Google or Wix set a first password and can be deleted without one', async () => {
  // One account each: tries are counted per account.
  for (const [A, filler] of [[U(1), ''], [U(2), 'f3a1c2d4-1111-4111-8111-aaaaaaaaaaaa'], [U(3), '!wix-0123456789abcdef0123456789abcdef']]) {
    reset()
    tables.users.push({ id: A, email: 'g@shop.test', name: 'G', role: 'user', password_hash: filler, token_version: 0, is_active: true, is_verified: true, otp_mode: 'always' })
    const token = await auth.signToken({ userId: A, email: 'g@shop.test', role: 'user', tv: 0 })
    assert.equal((await call('settings/security', { otp_mode: 'disabled' }, { method: 'PUT', token })).body.code, 'password_not_set', filler)
    assert.equal((await call('settings/password', { new_password: 'Str0ng!pass' }, { method: 'PUT', token })).body.code, 'email_code_required', filler)
    assert.equal((await call('settings/password', { action: 'send_code' }, { token })).status, 200, filler)
    const set = await call('settings/password', { email_code: code(), new_password: 'Str0ng!pass' }, { method: 'PUT', token })
    assert.equal(set.body.password_set, true, JSON.stringify(set.body))
    assert.equal(await auth.comparePassword('Str0ng!pass', tables.users[0].password_hash as string), true)
  }
  assert.equal(auth.hasPassword(await auth.hashPassword('x')), true)
  reset()
  tables.users.push({ id: B, email: 'w@shop.test', name: 'W', role: 'user', password_hash: '!wix-0123456789abcdef0123456789abcdef', token_version: 0, is_active: true, is_verified: true })
  const token = await auth.signToken({ userId: B, email: 'w@shop.test', role: 'user', tv: 0 })
  const gone = await call('settings/delete-account', { confirm: 'DELETE' }, { token })
  assert.equal(gone.status, 200, JSON.stringify(gone.body))
  assert.equal(tables.users[0].is_active, false)
})
