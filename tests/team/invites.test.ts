// Seats and invitations of the team, through the API routes: who takes a seat,
// what happens to someone with an account of their own, and a removal that
// failed half-way can be repeated.
import test, { after, before, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'

let db: FakeDb
let signToken: typeof import('../../lib/auth').signToken
const down = new Set<string>()
const tables: Record<string, Row[]> = {}
const DAY = 86400_000
const at = (days: number) => new Date(Date.now() + days * DAY).toISOString()
const token = 'a'.repeat(64)
let owner = '', ip = 0

const user = (p: Row = {}): Row => {
  const r = { id: randomUUID(), role: 'user', is_active: true, is_verified: true, token_version: 0, otp_mode: 'disabled', sub_account_of: null, plan_id: 'free', password_hash: 'x', ...p }
  tables.users.push({ email: `${r.id.slice(0, 8)}@example.com`, ...r })
  return tables.users[tables.users.length - 1]
}
const place = (p: Row): Row => {
  const r = { id: randomUUID(), owner_id: owner, user_id: null, name: 'M', email: 'm@example.com', role: 'agent', status: 'active', permissions: null, numbers_limited: false, created_at: at(-30), ...p }
  tables.team_members.push(r)
  return r
}
const invitation = (p: Row = {}) => place({ status: 'pending', invite_token: token, invite_expires_at: at(3), email: 'new@example.com', ...p })

async function call(route: string, method: string, who: Row | null, body: unknown = {}, query: Row = {}) {
  const handler = (await import(`../../pages/api/team/${route}`)).default
  const jwt = who ? await signToken({ userId: who.id, email: who.email, role: 'user', tv: who.token_version } as never) : ''
  const out: { status: number; body: any } = { status: 200, body: null }
  const res: any = {
    setHeader: () => res, getHeader: () => undefined, status: (s: number) => { out.status = s; return res },
    json: (b: unknown) => { out.body = b; return res }, send: (b: unknown) => { out.body = b; return res }, end: () => res,
  }
  const address = `10.0.${ip >> 8}.${ip++ & 255}`
  await handler({ method, body, query, cookies: {}, url: `/api/team/${route}`, headers: { ...(jwt ? { authorization: `Bearer ${jwt}` } : {}), 'x-forwarded-for': address, 'x-nf-client-connection-ip': address }, socket: { remoteAddress: address } }, res)
  return out
}

before(async () => {
  for (const t of ['users', 'team_members', 'api_keys', 'wix_user_links', 'whatsapp_instances', 'contacts', 'team_member_instances', 'system_settings', 'white_label_settings',
    'audit_events', 'governance_settings', 'auth_sessions', 'sub_accounts', 'rate_limits', 'crm_automation_settings', 'crm_routing_rules', 'governance_teams', 'governance_team_members',
    'governance_member_scopes', 'crm_branch_members', 'crm_member_presence', 'crm_member_shifts', 'workspace_links', 'mobile_push_tokens']) tables[t] = []
  tables.plans = [{ id: 'two', name: 'Starter', price_monthly: 10, max_team_members: 2, is_active: true }, { id: 'free', name: 'Free', price_monthly: 0, max_team_members: 1, is_active: true }]
  db = await startFakeDb(tables, { down })
  process.env.NEXT_PUBLIC_SUPABASE_URL = db.url
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test'
  process.env.JWT_SECRET = 'team-invites-test-secret-0123456789abcdef'
  signToken = (await import('../../lib/auth')).signToken
})
after(async () => { await db.close() })
beforeEach(() => {
  for (const t of ['users', 'team_members', 'contacts', 'whatsapp_instances', 'team_member_instances', 'api_keys']) tables[t].length = 0
  down.clear()
  owner = randomUUID()
  user({ id: owner, plan_id: 'two', email: `boss-${owner.slice(0, 6)}@example.com` })
})
const boss = () => tables.users.find(u => u.id === owner)!

test('an expired invitation takes no seat; open ones and active members do', async () => {
  place({ email: 'a@example.com' })
  invitation({ invite_expires_at: at(-1), invite_token: 'b'.repeat(64) })
  const list = await call('index', 'GET', boss())
  assert.deepEqual([list.status, list.body.seats, list.body.members.map((m: Row) => m.invite_expired)], [200, { limit: 2, used: 1 }, [false, true]])
  assert.equal((await call('index', 'POST', boss(), { email: 'c@example.com', name: 'C', role: 'agent' })).status, 201)
  const full = await call('index', 'POST', boss(), { email: 'd@example.com', name: 'D', role: 'agent' })
  assert.deepEqual([full.status, full.body.code, full.body.limit], [403, 'team_limit', 2])
})

test('inviting someone who is suspended names them instead of sending an invitation', async () => {
  const m = place({ status: 'suspended', email: 'off@example.com', name: 'Off' })
  const r = await call('index', 'POST', boss(), { email: 'Off@example.com', name: 'Off', role: 'agent' })
  assert.deepEqual([r.status, r.body.code, r.body.member], [409, 'member_suspended', { id: m.id, name: 'Off' }])
  assert.equal(tables.team_members.length, 1)
})

test('reactivating and accepting need a free seat', async () => {
  place({ email: 'a@example.com' }); place({ email: 'b@example.com' })
  const off = place({ status: 'suspended', email: 'off@example.com' })
  const again = await call('[id]', 'PUT', boss(), { status: 'active' }, { id: off.id })
  assert.deepEqual([again.status, again.body.code, off.status], [403, 'team_limit', 'suspended'])
  invitation()
  const accept = await call('invite/accept', 'POST', null, { token, password: 'Long-enough-1!' })
  assert.deepEqual([accept.status, accept.body.code], [409, 'team_full'])
  tables.team_members.splice(0, 1)
  assert.equal((await call('invite/accept', 'POST', null, { token, password: 'Long-enough-1!' })).status, 200)
})

test('someone with an account of their own confirms first', async () => {
  const inv = invitation()
  const own = user({ email: 'new@example.com' })
  tables.contacts.push({ id: randomUUID(), user_id: own.id }, { id: randomUUID(), user_id: own.id })
  const ask = await call('invite/accept', 'POST', own, { token })
  assert.deepEqual([ask.status, ask.body.code, ask.body.own, inv.status, own.sub_account_of], [409, 'own_account', { numbers: 0, contacts: 2, plan: null }, 'pending', null])
  const yes = await call('invite/accept', 'POST', own, { token, leave_own_account: true })
  assert.deepEqual([yes.status, inv.status, own.sub_account_of], [200, 'active', owner])
})

test('an empty account joins without a question', async () => {
  invitation()
  const own = user({ email: 'new@example.com' })
  assert.equal((await call('invite/accept', 'POST', own, { token })).status, 200)
})

test('a removal that failed can be repeated, and access has ended already', async () => {
  const m = user({ sub_account_of: owner })
  const row = place({ user_id: m.id, email: m.email })
  down.add('api_keys')
  assert.equal((await call('[id]', 'DELETE', boss(), {}, { id: row.id })).status, 500)
  assert.deepEqual([tables.team_members.length, row.status], [1, 'suspended'])
  down.clear()
  assert.equal((await call('[id]', 'DELETE', boss(), {}, { id: row.id })).status, 200)
  assert.deepEqual([tables.team_members.length, m.sub_account_of], [0, null])
})
