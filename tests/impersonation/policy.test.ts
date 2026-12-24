// Admin "Log in as user" — the pure rules (lib/impersonation/policy.ts).
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  IMP_TTL_MS, IMP_MAX_MS, IMPERSONATION_BLOCKS, ADMIN_ALLOWED_DURING_IMPERSONATION,
  impersonationClaims, readImpersonation, normalizeReason, grantExpiry, extendExpiry, canExtend,
  decideStart, impersonationBlock, normalizeApiPath, pickLang, blockedError, isWriteMethod,
} from '../../lib/impersonation/policy'

const ADMIN = '11111111-1111-4111-8111-111111111111'
const USER = '22222222-2222-4222-8222-222222222222'
const OWNER = '33333333-3333-4333-8333-333333333333'
const IMP = '44444444-4444-4444-8444-444444444444'
const T0 = Date.UTC(2026, 11, 14, 9, 0, 0)
const MIN = 60_000

// ── Claims ───────────────────────────────────────────────────────────────────
test('claims: built from valid input, unix seconds start, reason normalised', () => {
  const c = impersonationClaims({ adminId: ADMIN, reason: '  Fix\n an   error ', id: IMP, startedAt: T0 + 999 })
  assert.deepEqual(c, { imp: ADMIN, imp_reason: 'Fix an error', imp_id: IMP, imp_start: Math.floor((T0 + 999) / 1000) })
  assert.throws(() => impersonationClaims({ adminId: 'nope', reason: 'Fix it', id: IMP, startedAt: T0 }))
  assert.throws(() => impersonationClaims({ adminId: ADMIN, reason: 'x', id: IMP, startedAt: T0 }))
})

test('claims: a normal token is not an impersonation; a malformed imp is invalid', () => {
  assert.equal(readImpersonation({ userId: USER }), null)
  assert.equal(readImpersonation(null), null)
  const good = { ...impersonationClaims({ adminId: ADMIN, reason: 'Integration setup', id: IMP, startedAt: T0 }), exp: (T0 + IMP_TTL_MS) / 1000 }
  const r = readImpersonation(good)
  assert.ok(r !== null && typeof r === 'object')
  if (r !== null && typeof r === 'object') {
    assert.equal(r.adminId, ADMIN); assert.equal(r.id, IMP); assert.equal(r.reason, 'Integration setup')
    assert.equal(r.startedAt, T0); assert.equal(r.expiresAt, T0 + IMP_TTL_MS)
  }
  for (const bad of [
    { ...good, imp: 'not-a-uuid' }, { ...good, imp_id: undefined }, { ...good, imp_reason: '  ' },
    { ...good, imp_start: 'soon' }, { ...good, exp: undefined },
    // exp beyond the 4 h cap (+1 min clock slack) → never accepted
    { ...good, exp: (T0 + IMP_MAX_MS + 2 * MIN) / 1000 },
  ]) assert.equal(readImpersonation(bad as never), 'invalid', JSON.stringify(bad))
})

test('reason: required, one line, 3..300 chars', () => {
  assert.equal(normalizeReason(undefined), null)
  assert.equal(normalizeReason('  ab '), null)
  assert.equal(normalizeReason('Support ticket #42'), 'Support ticket #42')
  assert.equal(normalizeReason('a\u0000b\tc'), 'a b c')
  assert.equal(normalizeReason('x'.repeat(500))!.length, 300)
})

// ── Expiry / extend cap ──────────────────────────────────────────────────────
test('expiry: 60 minutes per grant, never past start + 4 h', () => {
  assert.equal(grantExpiry(T0, T0), T0 + 60 * MIN)
  assert.equal(grantExpiry(T0, T0 + 200 * MIN), T0 + 240 * MIN)
  assert.equal(grantExpiry(T0, T0 + 239 * MIN), T0 + 240 * MIN)
})

test('extend: +60 min from now, capped at 4 h, refused when expired or nothing to gain', () => {
  // At minute 50 of the first hour → until minute 110.
  assert.deepEqual(extendExpiry(T0, T0 + 60 * MIN, T0 + 50 * MIN), { ok: true, expiresAt: T0 + 110 * MIN })
  // Near the cap → clamped to 240.
  assert.deepEqual(extendExpiry(T0, T0 + 220 * MIN, T0 + 210 * MIN), { ok: true, expiresAt: T0 + 240 * MIN })
  // Already at the cap.
  assert.deepEqual(extendExpiry(T0, T0 + 240 * MIN, T0 + 230 * MIN), { ok: false, code: 'cap_reached' })
  // Less than a minute to gain is not an extension.
  assert.deepEqual(extendExpiry(T0, T0 + 240 * MIN - 30_000, T0 + 230 * MIN), { ok: false, code: 'cap_reached' })
  // Expired sessions cannot be revived.
  assert.deepEqual(extendExpiry(T0, T0 + 60 * MIN, T0 + 61 * MIN), { ok: false, code: 'expired' })
  assert.deepEqual(extendExpiry(T0, T0 + 300 * MIN, T0 + 241 * MIN), { ok: false, code: 'expired' })
  assert.equal(canExtend(T0, T0 + 60 * MIN, T0 + 10 * MIN), true)
  // Repeated extends never exceed the cap.
  let exp = grantExpiry(T0, T0)
  for (let m = 30; m < 240; m += 30) {
    const r = extendExpiry(T0, exp, T0 + m * MIN)
    if (r.ok) exp = r.expiresAt
    assert.ok(exp <= T0 + IMP_MAX_MS)
  }
  assert.equal(exp, T0 + IMP_MAX_MS)
})

// ── Refusal rules ────────────────────────────────────────────────────────────
const user = (p: Record<string, unknown> = {}) => ({ id: USER, role: 'user', is_active: true, sub_account_of: null, deletion_requested_at: null, ...p })

test('refusals: reason, missing user, self, admin, deleted, already impersonating; a suspended account can be opened', () => {
  const base = { adminId: ADMIN, reason: 'Fix an error', alreadyImpersonating: false, owner: null }
  assert.deepEqual(decideStart({ ...base, target: user() }), { ok: true, accountId: USER, viaMember: false })
  const code = (r: ReturnType<typeof decideStart>) => (r.ok ? 'ok' : r.code)
  assert.equal(code(decideStart({ ...base, reason: ' ', target: user() })), 'invalid_reason')
  assert.equal(code(decideStart({ ...base, target: null })), 'not_found')
  assert.equal(code(decideStart({ ...base, target: user({ id: ADMIN, role: 'admin' }) })), 'self')
  assert.equal(code(decideStart({ ...base, target: user({ role: 'admin' }) })), 'target_admin')
  assert.equal(code(decideStart({ ...base, target: user({ is_active: false }) })), 'ok')
  assert.equal(code(decideStart({ ...base, target: user({ is_active: false, deletion_requested_at: '2026-12-01T00:00:00Z' }) })), 'target_deleted')
  assert.equal(code(decideStart({ ...base, alreadyImpersonating: true, target: user() })), 'already_impersonating')
  // NULL is_active counts as active (as in getAuthUser).
  assert.equal(code(decideStart({ ...base, target: user({ is_active: null }) })), 'ok')
  const s = decideStart({ ...base, target: user({ role: 'admin' }) })
  assert.ok(!s.ok && s.status === 403)
})

test('refusals: a team member maps to the owner account, whose rules then apply', () => {
  const base = { adminId: ADMIN, reason: 'Support ticket #12', alreadyImpersonating: false }
  const member = user({ sub_account_of: OWNER })
  const owner = user({ id: OWNER })
  assert.deepEqual(decideStart({ ...base, target: member, owner }), { ok: true, accountId: OWNER, viaMember: true })
  const code = (r: ReturnType<typeof decideStart>) => (r.ok ? 'ok' : r.code)
  assert.equal(code(decideStart({ ...base, target: member, owner: null })), 'owner_not_found')
  assert.equal(code(decideStart({ ...base, target: member, owner: user({ id: 'someone-else' }) })), 'owner_not_found')
  assert.equal(code(decideStart({ ...base, target: member, owner: user({ id: OWNER, role: 'admin' }) })), 'target_admin')
  assert.equal(code(decideStart({ ...base, target: member, owner: user({ id: OWNER, is_active: false, deletion_requested_at: '2026-12-01T00:00:00Z' }) })), 'target_deleted')
  // The admin's own team-member login, or an admin owner, is still refused.
  assert.equal(code(decideStart({ ...base, adminId: OWNER, target: member, owner })), 'self')
})

// ── Block list ───────────────────────────────────────────────────────────────
const blocked = (m: string, p: string) => impersonationBlock(m, p)?.id ?? null

test('block list: every required area is covered', () => {
  const cases: [string, string, string][] = [
    // admin powers
    ['GET', '/api/admin/users', 'admin_api'], ['POST', '/api/admin/impersonate', 'admin_api'], ['PUT', '/api/admin/settings', 'admin_api'],
    // password / email / 2FA / passkeys / SSO
    ['PUT', '/api/settings/password', 'password'], ['POST', '/api/settings/password', 'password'],
    ['PUT', '/api/settings/security', 'two_factor'], ['POST', '/api/settings/security', 'two_factor'],
    ['DELETE', '/api/settings/devices/abc', 'trusted_devices'], ['PUT', '/api/settings/email', 'email_change'],
    ['POST', '/api/settings/passkeys/register', 'passkeys'], ['POST', '/api/auth/passkey/register', 'auth_flows'],
    ['POST', '/api/auth/verify-otp', 'auth_flows'], ['GET', '/api/auth/sso/start', 'auth_flows'],
    ['PUT', '/api/governance/security', 'login_security'], ['POST', '/api/governance/security/sso', 'sso'],
    ['GET', '/api/whatsapp/instances/7c9e6679-7425-40de-944b-e07fc1f90ae7/register', 'number_pin'],
    // deleting the account
    ['POST', '/api/settings/delete-account', 'delete_account'], ['POST', '/api/mobile/delete-account', 'mobile_api'],
    // API key secrets
    ['POST', '/api/settings/api-keys', 'api_key_create'], ['GET', '/api/settings/default-api-key', 'default_api_key'],
    ['POST', '/api/settings/default-api-key', 'default_api_key'],
    // payments / subscriptions (Stripe, Wix, IAP)
    ['POST', '/api/billing', 'billing'], ['POST', '/api/billing/redeem-gift', 'billing_gift'], ['POST', '/api/wix/billing', 'wix_billing'],
    ['POST', '/api/mobile/iap/verify', 'mobile_api'], ['GET', '/api/reseller/stripe-connect/authorize', 'reseller_stripe_connect'],
    // logging out other sessions
    ['POST', '/api/auth/logout-all', 'auth_flows'], ['DELETE', '/api/governance/security/sessions', 'sessions_revoke'],
    ['DELETE', '/api/extension/sessions/7c9e6679-7425-40de-944b-e07fc1f90ae7', 'extension_sessions'],
    // privacy / DSR exports
    ['GET', '/api/governance/privacy/contacts/7c9e6679-7425-40de-944b-e07fc1f90ae7/export', 'dsr_export'],
    ['POST', '/api/governance/privacy/contacts/7c9e6679-7425-40de-944b-e07fc1f90ae7/erase', 'dsr_erase'],
    ['GET', '/api/governance/privacy/consent/export', 'consent_export'], ['GET', '/api/governance/backups/7c9e6679-7425-40de-944b-e07fc1f90ae7', 'backup_download'],
    // legal terms
    ['POST', '/api/legal/accept', 'legal_accept'],
    // access that would outlive the session
    ['POST', '/api/team', 'team_invite'], ['POST', '/api/governance/workspaces/switch', 'workspaces'],
    ['POST', '/api/extension/pairing', 'extension_pairing'], ['POST', '/api/mobile/session', 'mobile_api'],
  ]
  for (const [m, p, id] of cases) assert.equal(blocked(m, p), id, `${m} ${p}`)
})

test('block list: the work support is there for stays allowed', () => {
  const allowed: [string, string][] = [
    ['GET', '/api/auth/me'], ['POST', '/api/auth/me'],
    ['POST', '/api/admin/impersonate/stop'], ['POST', '/api/admin/impersonate/extend'],
    ['GET', '/api/settings/api-keys'], ['PUT', '/api/settings/api-keys/7c9e6679-7425-40de-944b-e07fc1f90ae7'],
    ['GET', '/api/billing'], ['GET', '/api/billing/plan-features'], ['GET', '/api/governance/security/sessions'],
    ['GET', '/api/governance/security'], ['GET', '/api/governance/workspaces'], ['GET', '/api/team'], ['PUT', '/api/settings/profile'],
    ['POST', '/api/instances'], ['PUT', '/api/integrations/whmcs'], ['POST', '/api/automation'], ['POST', '/api/chat/send'],
    ['POST', '/api/channels/accounts'], ['PUT', '/api/settings/wix-settings'], ['POST', '/api/commerce/payment-accounts'],
    ['GET', '/api/governance/backups'], ['GET', '/api/contacts'], ['DELETE', '/api/contacts/7c9e6679-7425-40de-944b-e07fc1f90ae7'],
    ['POST', '/api/whatsapp/instances/7c9e6679-7425-40de-944b-e07fc1f90ae7/register'],
  ]
  for (const [m, p] of allowed) assert.equal(blocked(m, p), null, `${m} ${p}`)
  assert.deepEqual([...ADMIN_ALLOWED_DURING_IMPERSONATION].sort(), ['/api/admin/impersonate/extend', '/api/admin/impersonate/stop'])
})

test('block list: path tricks do not slip through', () => {
  for (const p of [
    '/api/ADMIN/users', '/api//admin/users', '/api/admin/users/', '/api/admin/users?x=1', '/api/%61dmin/users',
    '/api/%2561dmin/users', '/api/settings/../admin/users', '/api/./admin/users', '/api\\admin\\users',
  ]) assert.equal(blocked('GET', p), 'admin_api', p)
  assert.equal(blocked('PUT', '/api/settings/password/'), 'password')
  assert.equal(blocked('POST', '/api/admin/impersonate/stop/../../users'), 'admin_api')
  // Unparseable encoding → blocked.
  assert.ok(impersonationBlock('GET', '/api/%E0%A4%A'))
  assert.equal(normalizeApiPath('/API//Settings/./Password/?a=b'), '/api/settings/password')
})

test('block list: one list, unique ids, valid shape', () => {
  const ids = IMPERSONATION_BLOCKS.map(r => r.id)
  assert.equal(new Set(ids).size, ids.length)
  for (const r of IMPERSONATION_BLOCKS) {
    assert.ok(r.path.startsWith('/api/'), r.id)
    assert.ok(r.methods === '*' || r.methods.length > 0, r.id)
  }
  assert.equal(isWriteMethod('get'), false)
  assert.equal(isWriteMethod('PATCH'), true)
})

test('localized errors: language from cookie, then Accept-Language, then English', () => {
  assert.equal(pickLang('ar', 'fr-FR'), 'ar')
  assert.equal(pickLang(undefined, 'tr-TR,tr;q=0.9'), 'tr')
  assert.equal(pickLang('de', 'de-DE'), 'en')
  const rule = impersonationBlock('PUT', '/api/settings/password')!
  for (const l of ['en', 'ar', 'fr', 'tr'] as const) {
    const e = blockedError(l, rule)
    assert.equal(e.code, 'impersonation_blocked')
    assert.equal(e.group, 'credentials')
    assert.ok(e.error.length > 10)
  }
  assert.notEqual(blockedError('ar', rule).error, blockedError('en', rule).error)
})
