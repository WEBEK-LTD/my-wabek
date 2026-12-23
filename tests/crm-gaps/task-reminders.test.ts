// Task reminders through the real API routes, against a stand-in database: npm run test:crm-gaps
import '../governance/next-stub.mjs'
import { after, before, beforeEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import type { NextApiHandler } from 'next'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'

const OWNER = '11111111-1111-4111-8111-111111111111'
const DUE = '2027-03-01T10:00:00.000Z'
const LATER = '2027-03-02T10:00:00.000Z'

describe('task reminders', () => {
  const tables: Record<string, Row[]> = {
    users: [{ id: OWNER, name: 'Owner', email: 'owner@example.com', role: 'user', is_active: true, sub_account_of: null, token_version: 0, plan_id: 'pro', plan_expires_at: null }],
    plans: [{ id: 'pro', name: 'Pro', allow_crm_customers: true, allow_api: true }],
    team_members: [], sub_accounts: [], api_keys: [], system_settings: [], contacts: [], crm_tasks: [],
  }
  let db: FakeDb
  let token = ''
  let tasks: NextApiHandler, task: NextApiHandler, v1Tasks: NextApiHandler

  before(async () => {
    db = await startFakeDb(tables)
    process.env.NEXT_PUBLIC_SUPABASE_URL = db.url
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test'
    process.env.JWT_SECRET = 'crm-test-secret-0123456789abcdef'
    token = await (await import('../../lib/auth')).signToken({ userId: OWNER, email: 'owner@example.com', role: 'user', tv: 0 } as never)
    tasks = (await import('../../pages/api/crm/tasks/index')).default
    task = (await import('../../pages/api/crm/tasks/[id]')).default
    v1Tasks = (await import('../../pages/api/v1/crm/tasks/index')).default
  })
  after(() => db.close())
  beforeEach(() => { tables.crm_tasks = [] })

  const call = async (handler: NextApiHandler, method: string, body: Row, query: Record<string, string> = {}) => {
    const res = {
      code: 200, body: null as { task: Row } | null, headersSent: false,
      status(c: number) { this.code = c; return this }, json(b: { task: Row }) { this.body = b; return this }, end() { return this },
      setHeader() { return this }, getHeader() { return undefined },
    }
    await handler({ method, body, query, headers: { authorization: `Bearer ${token}`, 'x-forwarded-for': '203.0.113.10' }, cookies: {}, socket: {}, url: '/api/test' } as never, res as never)
    assert.ok(res.code < 300, `${res.code} ${JSON.stringify(res.body)}`)
    return res.body!.task
  }

  for (const [where, handler] of [['dashboard', () => tasks], ['public API', () => v1Tasks]] as const) {
    test(`${where}: no field = at the due time, null = no reminder, a time = that time`, async () => {
      const remind = async (more: Row) => (await call(handler(), 'POST', { title: 'Call', due_at: DUE, ...more })).remind_at
      assert.equal(await remind({}), DUE)
      assert.equal(await remind({ remind_at: null }), null)
      assert.equal(await remind({ remind_at: LATER }), LATER)
    })
  }

  test('a new due date moves a reminder at the due time and leaves "no reminder" alone', async () => {
    const row = (more: Row) => ({ id: `22222222-2222-4222-8222-${String(tables.crm_tasks.length).padStart(12, '0')}`, user_id: OWNER, title: 'Call', status: 'open', due_at: DUE, remind_at: DUE, reminder_sent_at: null, assignee_id: OWNER, ...more })
    const after = async (more: Row, patch: Row) => {
      const r = row(more)
      tables.crm_tasks.push(r)
      const t = await call(task, 'PATCH', patch, { id: r.id })
      return [t.remind_at, t.reminder_sent_at]
    }
    const sent = '2027-03-01T10:00:20.000Z'
    assert.deepEqual(await after({}, { due_at: LATER }), [LATER, null])
    assert.deepEqual(await after({ remind_at: null }, { due_at: LATER }), [null, null])
    // Editing something else sends the unchanged time along: the reminder does not go out a second time.
    assert.deepEqual(await after({ remind_at: '2027-03-01T10:00:15+00:00', reminder_sent_at: sent }, { priority: 'high', remind_at: DUE }), [DUE, sent])
    assert.deepEqual(await after({ reminder_sent_at: sent }, { remind_at: LATER }), [LATER, null])
  })
})
