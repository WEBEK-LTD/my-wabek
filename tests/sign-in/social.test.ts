// "Continue with Google / Facebook / GitHub" done by the site itself, against stand-in providers.
// Run: node scripts/run-ts-tests.mjs tests/sign-in
import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'

const tables: Record<string, Row[]> = {}
const TABLES = ['users', 'otp_pending', 'system_settings', 'system_logs', 'rate_limits', 'plans', 'auth_sessions', 'notifications', 'trusted_devices', 'team_members', 'workspace_links', 'push_tokens', 'email_templates', 'account_governance', 'governance_settings', 'reseller_invites', 'reseller_profiles', 'reseller_referrals', 'affiliates']
const A = '11111111-1111-4111-8111-111111111111'
let db: FakeDb, keys: Record<string, string> = {}
const real = globalThis.fetch
const asked: { url: string; body: URLSearchParams | null; auth: string }[] = []
let answers: Record<string, unknown> = {}

const call = async (path: string, query: Row, cookies: Row = {}) => {
  const handler = (await import(`../../pages/api/auth/oauth/${path}`)).default
  const out = { status: 200, to: '', cookies: [] as string[] }
  const headers: Record<string, any> = {}
  const res: any = {
    status(s: number) { out.status = s; return res }, json() { return res }, end() { return res },
    redirect(a: any, b?: any) { out.to = String(b ?? a); return res },
    setHeader(k: string, v: any) { headers[k.toLowerCase()] = v; return res }, getHeader(k: string) { return headers[k.toLowerCase()] },
  }
  await handler({ method: 'GET', url: `/api/auth/oauth/${path}`, query, body: {}, cookies, headers: { 'x-forwarded-for': '10.0.0.1' }, socket: {} }, res)
  out.cookies = [headers['set-cookie'] || []].flat()
  return out
}
const jar = (list: string[]) => Object.fromEntries(list.map(c => c.split(';')[0]).map(c => [c.slice(0, c.indexOf('=')), c.slice(c.indexOf('=') + 1)]))
/** There and back: the answer of the callback, with `change` applied to what the provider sends. */
const trip = async (provider: string, change: Row = {}, more: Row = {}) => {
  const go = await call('[provider]', { provider, ...more })
  const url = new URL(go.to)
  return { url, go, back: await call('callback', { code: 'the-code', state: url.searchParams.get('state'), ...change }, jar(go.cookies)) }
}
const session = (o: { cookies: string[] }) => o.cookies.some(c => /^wabek_token=[^;]{20}/.test(c) || /^[a-z_]*token[a-z_]*=[^;]{20}/i.test(c))

before(async () => {
  for (const k of TABLES) tables[k] = []
  db = await startFakeDb(tables, { or: true })
  Object.assign(process.env, { NEXT_PUBLIC_SUPABASE_URL: db.url, NEXT_PUBLIC_SUPABASE_DATABASE_URL: 'https://old.supabase.test', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: 'k', JWT_SECRET: 'x'.repeat(40), NEXT_PUBLIC_APP_URL: 'https://site.test' })
  ;(await import('../../lib/platform-keys')).__setPlatformKeyLoader(async () => keys)
  Object.defineProperty(await import('../../lib/email'), 'sendEmail', { value: async () => true })
  Object.defineProperty(await import('../../lib/platform-growth/hooks'), 'onSignup', { value: async () => {} })
  globalThis.fetch = (async (input: any, init?: any) => {
    const url = String(input?.url || input)
    if (url.startsWith(db.url)) return real(input, init)
    asked.push({ url, body: init?.body ? new URLSearchParams(String(init.body)) : null, auth: new Headers(init?.headers).get('authorization') || '' })
    const hit = Object.keys(answers).find(k => url.startsWith(k))
    return hit ? Response.json(answers[hit]) : new Response('{"error":"not here"}', { status: 404 })
  }) as typeof fetch
})
after(() => { globalThis.fetch = real; db.close() })
beforeEach(async () => {
  for (const k of TABLES) tables[k] = []
  asked.length = 0; answers = {}
  keys = Object.fromEntries(['GOOGLE', 'FACEBOOK', 'GITHUB'].flatMap(p => [[`LOGIN_${p}_CLIENT_ID`, `${p}-id`], [`LOGIN_${p}_CLIENT_SECRET`, `${p}-secret`]]))
  ;(await import('../../lib/platform-keys')).clearPlatformKeyCache()
  tables.users = [{ id: A, email: 'sara@shop.test', name: 'Sara', role: 'user', password_hash: 'x', is_verified: true, is_active: true, token_version: 0 }]
})

test('Google: goes straight to Google and signs the same account in', async () => {
  answers = { 'https://oauth2.googleapis.com/token': { access_token: 'tok' }, 'https://openidconnect.googleapis.com/v1/userinfo': { email: 'Sara@Shop.test', email_verified: true, name: 'Sara G' } }
  const { url, back } = await trip('google', {}, { redirect: '/dashboard/inbox' })
  assert.equal(url.host, 'accounts.google.com')
  assert.equal(url.searchParams.get('redirect_uri'), 'https://site.test/api/auth/oauth/callback')
  const form = asked[0].body!
  assert.equal(createHash('sha256').update(form.get('code_verifier')!).digest('base64url'), url.searchParams.get('code_challenge'))
  assert.equal(form.get('client_secret'), 'GOOGLE-secret')
  assert.equal(asked[1].auth, 'Bearer tok')
  assert.equal(back.to, 'https://site.test/auth/oauth-success?redirect=%2Fdashboard%2Finbox')
  assert.ok(session(back), 'a session cookie')
  assert.equal(tables.users.length, 1)
})

test('an address the provider has not verified does not open the account', async () => {
  answers = { 'https://oauth2.googleapis.com/token': { access_token: 'tok' }, 'https://openidconnect.googleapis.com/v1/userinfo': { email: 'sara@shop.test', email_verified: false } }
  const { back } = await trip('google')
  assert.match(back.to, /error=oauth_unverified/)
  assert.ok(!session(back))
  answers = { 'https://github.com/login/oauth/access_token': { access_token: 'tok' }, 'https://api.github.com/user/emails': [{ email: 'sara@shop.test', verified: false, primary: true }], 'https://api.github.com/user': { login: 'thief', email: 'sara@shop.test' } }
  assert.match((await trip('github')).back.to, /error=oauth_unverified/)
})

test('another state, no state, or another browser: refused before the code is used', async () => {
  answers = { 'https://oauth2.googleapis.com/token': { access_token: 'tok' }, 'https://openidconnect.googleapis.com/v1/userinfo': { email: 'sara@shop.test', email_verified: true } }
  for (const state of ['wrong', undefined, ['a', 'b']]) assert.match((await trip('google', { state })).back.to, /error=oauth_failed/)
  assert.match((await call('callback', { code: 'c', state: 's' })).to, /error=oauth_state/)
  assert.equal(asked.length, 0)
})

test('GitHub: the primary verified address; a new account is made', async () => {
  answers = { 'https://github.com/login/oauth/access_token': { access_token: 'tok' }, 'https://api.github.com/user/emails': [{ email: 'other@x.test', verified: true, primary: false }, { email: 'new@x.test', verified: true, primary: true }], 'https://api.github.com/user': { login: 'newbie', name: null, avatar_url: 'https://a.test/p.png' } }
  const { url, back } = await trip('github')
  assert.equal(`${url.host}${url.pathname}`, 'github.com/login/oauth/authorize')
  assert.match(back.to, /oauth-success\?redirect=%2Fdashboard%2Fsetup/)
  assert.deepEqual(tables.users.map(u => [u.email, u.name]).at(-1), ['new@x.test', 'newbie'])
})

test('Facebook: signs in; an account without an address is refused', async () => {
  answers = { 'https://graph.facebook.com/': {} }
  const g = globalThis.fetch
  let me: Row = { id: '1', name: 'Sara F', email: 'sara@shop.test' }
  globalThis.fetch = (async (u: any, i?: any) => (String(u).includes('/oauth/access_token') ? Response.json({ access_token: 'tok' }) : String(u).includes('/me?') ? (assert.match(String(u), /appsecret_proof=[0-9a-f]{64}/), Response.json(me)) : g(u, i))) as typeof fetch
  try {
    const { url, back } = await trip('facebook')
    assert.equal(url.host, 'www.facebook.com')
    assert.equal(url.searchParams.get('scope'), 'email,public_profile')
    assert.ok(session(back))
    me = { id: '2', name: 'No Mail' }
    assert.match((await trip('facebook')).back.to, /error=oauth_unverified/)
  } finally { globalThis.fetch = g }
})

test('the provider refuses the code: back to the sign-in page, nobody signed in', async () => {
  answers = { 'https://github.com/login/oauth/access_token': { error: 'bad_verification_code' } }
  const { back } = await trip('github')
  assert.match(back.to, /error=oauth_failed/)
  assert.ok(!session(back))
})

test('without both keys the old Supabase project still does it', async () => {
  delete keys.LOGIN_GOOGLE_CLIENT_SECRET
  const go = await call('[provider]', { provider: 'google' })
  assert.equal(new URL(go.to).host, 'old.supabase.test')
})
