// Team → Performance through the API route: the period starts at midnight of
// the account, a member only sees their own figures, an error is not "no replies".
import '../governance/next-stub.mjs'
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { NextApiHandler } from 'next'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'
import { dayKeyInTz } from '../../lib/tz-dates'
import { agentStats, typedBy } from '../../lib/reports/core/agents'

const OWNER = randomUUID(), SARA = randomUUID(), OMAR = randomUUID()
const user = (id: string, p: Row = {}) => ({ id, email: `${id.slice(0, 8)}@example.com`, name: null, role: 'user', is_active: true, sub_account_of: null, token_version: 0, plan_id: 'biz', timezone: 'UTC', ...p })
const member = (id: string, name: string, status = 'active') => ({ id: randomUUID(), owner_id: OWNER, user_id: id, name, email: null, role: 'agent', status, permissions: null })
const tables: Record<string, Row[]> = {
  plans: [{ id: 'biz', name: 'Business' }], system_settings: [],
  users: [user(OWNER, { timezone: 'Asia/Riyadh' }), user(SARA, { sub_account_of: OWNER }), user(OMAR, { sub_account_of: OWNER })],
  team_members: [member(SARA, 'Sara'), member(OMAR, 'Omar', 'suspended')],
}
const FIGURES: Row[] = [
  { member_id: SARA, messages: 1500, conversations: 420, inbound: 2000, avg_response_minutes: 12.4, last_active: '2026-12-10T10:00:00Z' },
  { member_id: OWNER, messages: 30, conversations: 9, inbound: 10, avg_response_minutes: null, last_active: '2026-12-09T10:00:00Z' },
]

let db: FakeDb
let handler: NextApiHandler
let sign: (id: string) => Promise<string>
let asked: Row = {}

before(async () => {
  db = await startFakeDb(tables, { rpc: { team_message_stats: a => { asked = a; return FIGURES.filter(f => !a.p_member || f.member_id === a.p_member) } } })
  process.env.NEXT_PUBLIC_SUPABASE_URL = db.url
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test'
  process.env.JWT_SECRET = 'reports-test-secret-0123456789abcdef'
  const auth = await import('../../lib/auth')
  sign = id => auth.signToken({ userId: id, email: 'x@example.com', role: 'user', tv: 0 } as never)
  handler = (await import('../../pages/api/team/performance')).default
})
after(() => db.close())

async function get(id: string, range: string) {
  const out = { status: 0, body: {} as any } // eslint-disable-line @typescript-eslint/no-explicit-any
  const res = { status(s: number) { out.status = s; return this }, json(b: unknown) { out.body = b; return this }, setHeader() {}, getHeader() {}, end() {} }
  await handler({ method: 'GET', headers: { authorization: `Bearer ${await sign(id)}` }, cookies: {}, socket: {}, url: '/api/team/performance', query: { range } } as never, res as never)
  return out
}

test('the owner sees the active members with every reply counted', async () => {
  const r = await get(OWNER, '7d')
  assert.equal(r.body.mode, 'team')
  assert.deepEqual(r.body.members.map((m: Row) => [m.name, m.messages_sent, m.conversations_handled, m.response_rate, m.avg_response_minutes]), [['Sara', 1500, 420, 75, 12]])
  assert.deepEqual([r.body.owner.messages_sent, r.body.owner.response_rate, r.body.owner.avg_response_minutes], [30, 100, null])
  assert.equal(asked.p_owner, OWNER)
})

test('"today" and "7 days" start at midnight in the account\'s time zone', async () => {
  for (const [range, back] of [['1d', 0], ['7d', 6], ['30d', 29]] as const) {
    await get(OWNER, range)
    const since = new Date(String(asked.p_since))
    assert.equal(since.toISOString().slice(10), 'T21:00:00.000Z') // 00:00 in Riyadh
    assert.equal(dayKeyInTz(since, 'Asia/Riyadh'), dayKeyInTz(Date.now() - back * 86400_000, 'Asia/Riyadh'))
  }
})

test('a member gets the same figures the owner sees for them', async () => {
  const r = await get(SARA, '30d')
  assert.equal(asked.p_owner, OWNER); assert.equal(asked.p_member, SARA)
  assert.equal(r.body.mode, 'self')
  assert.deepEqual(r.body.stats, { conversations_handled: 420, messages_sent: 1500, response_rate: 75, avg_response_minutes: 12, last_active: '2026-12-10T10:00:00Z' })
})

test('reports: a status text sent by a click is nobody\'s reply', () => {
  const row = (source: string | null, automated: string | null) => ({ direction: 'outbound', sent_by: SARA, source, automated })
  assert.equal(typedBy(row('live_chat', null)), SARA)
  assert.equal(typedBy(row('support_reply', 'false')), SARA)
  for (const m of [row('support_reply', 'true'), row('support_reply', null), row('commerce', null), row(null, null)]) assert.equal(typedBy(m), null)
  // The customer waited 5 minutes for a status text, 20 for the next question's answer.
  const at = (m: number) => new Date(Date.UTC(2026, 11, 1, 9, m)).toISOString()
  const r = agentStats([
    { contact_id: 'c', direction: 'inbound', created_at: at(0) }, { contact_id: 'c', direction: 'outbound', created_at: at(5), sent_by: typedBy(row('support_reply', 'true')) },
    { contact_id: 'c', direction: 'inbound', created_at: at(10) }, { contact_id: 'c', direction: 'outbound', created_at: at(30), sent_by: typedBy(row('live_chat', null)) },
  ], 0, Infinity)
  assert.deepEqual(r.agents.map(a => [a.messages_sent, a.avg_response_min]), [[1, 20]])
})
