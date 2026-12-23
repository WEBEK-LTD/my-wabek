// Team members limited to some WhatsApp numbers (Team → Inboxes): which numbers
// they may use when a number is deleted or the lookup fails, who is notified
// about a chat, and which messages the customer timeline has for them.
// The API routes: tests/team/api.test.ts.
import test, { after, before, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { startFakeDb, type FakeDb, type Row } from './fake-postgrest'

const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'
const owner = randomUUID(), limited = randomUUID(), free = randomUUID(), agency = randomUUID()
const contact = randomUUID()

let db: FakeDb
let access: typeof import('../../lib/inbox-access')
let recipients: typeof import('../../lib/team-recipients')
let client: ReturnType<typeof import('../../lib/supabase').supabaseAdmin>

const tables: Record<string, Row[]> = {
  whatsapp_instances: [{ id: A, user_id: owner, status: 'connected' }, { id: B, user_id: owner, status: 'connected' }],
  team_members: [], team_member_instances: [], messages: [],
}

before(async () => {
  db = await startFakeDb(tables)
  process.env.NEXT_PUBLIC_SUPABASE_URL = db.url
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test'
  access = await import('../../lib/inbox-access')
  recipients = await import('../../lib/team-recipients')
  client = (await import('../../lib/supabase')).supabaseAdmin()
})
after(async () => { await db.close() })

beforeEach(() => {
  tables.team_members = [
    { id: 'm1', owner_id: owner, user_id: limited, status: 'active', role: 'agent', permissions: null, numbers_limited: true },
    { id: 'm2', owner_id: owner, user_id: free, status: 'active', role: 'agent', permissions: null, numbers_limited: false },
  ]
  tables.team_member_instances = [{ member_user_id: limited, instance_id: A }]
  tables.messages = [
    { id: 'on-a', user_id: owner, contact_id: contact, instance_id: A, direction: 'inbound', type: 'text', content: 'to A', status: 'received', created_at: '2026-01-02T00:00:00Z' },
    { id: 'on-b', user_id: owner, contact_id: contact, instance_id: B, direction: 'inbound', type: 'text', content: 'to B', status: 'received', created_at: '2026-01-03T00:00:00Z' },
    { id: 'deleted-number', user_id: owner, contact_id: contact, instance_id: null, direction: 'outbound', type: 'text', content: 'old number', status: 'sent', created_at: '2026-01-04T00:00:00Z' },
  ]
})

const numbersOf = (userId: string) => access.getAllowedInstances(client, userId, owner)

test('numbers: the owner, an agency and members without a limit have all of them', async () => {
  assert.equal(await numbersOf(owner), null)
  assert.equal(await numbersOf(free), null)
  assert.equal(await numbersOf(agency), null)
})

test('numbers: a limited member has the chosen ones, and none once they are deleted', async () => {
  assert.deepEqual(await numbersOf(limited), [A])
  tables.team_member_instances = []
  assert.deepEqual(await numbersOf(limited), [])
  assert.equal(await access.memberMayUseInstance(client, { userId: owner, actualUserId: limited }, A), false)
  assert.equal(await access.canUseInstance(client, owner, B, await numbersOf(limited)), false)
})

test('numbers: a list saved without the flag still limits', async () => {
  delete tables.team_members[0].numbers_limited
  assert.deepEqual(await numbersOf(limited), [A])
})

test('numbers: a failed lookup never means all numbers', async () => {
  const { team_member_instances, team_members } = tables
  delete tables.team_member_instances
  await assert.rejects(numbersOf(limited))
  await assert.rejects(access.memberMayUseInstance(client, { userId: owner, actualUserId: limited }, B))
  tables.team_member_instances = []
  delete tables.team_members
  await assert.rejects(numbersOf(limited))
  Object.assign(tables, { team_member_instances, team_members })
})

test('notifications: only members who can open the chat', async () => {
  const allowed = async (instanceId: string | null) => [...(await recipients.teamAudience(owner, 'inbox', instanceId))!.allowed].sort()
  const both = [limited, free].sort()
  assert.deepEqual(await allowed(null), both)
  assert.deepEqual(await allowed(A), both)
  assert.deepEqual(await allowed(B), [free])
  assert.deepEqual(await allowed(recipients.NO_NUMBER), [free])
  tables.team_member_instances = []
  assert.deepEqual(await allowed(A), [free])
})

test('timeline: messages on other numbers stay hidden from a limited member', async () => {
  Object.assign(tables, { link_clicks: [], crm_notes: [], crm_tasks: [], crm_lifecycle_history: [], crm_merge_log: [], crm_deals: [], campaigns: [] })
  const { contactTimeline } = await import('../../lib/crm/timeline')
  const { FULL_ACCESS } = await import('../../lib/governance/scope')
  const seen = async (userId: string) => (await contactTimeline(client, {
    ownerId: owner, contact: { id: contact, phone: '966500000001', created_at: '2026-01-01T00:00:00Z' }, people: [], canInbox: true, canCampaigns: true, instances: await numbersOf(userId), access: FULL_ACCESS,
  })).events.filter(e => e.kind === 'message').map(e => e.id)
  assert.deepEqual(await seen(owner), ['m-deleted-number', 'm-on-b', 'm-on-a'])
  assert.deepEqual(await seen(limited), ['m-on-a'])
})
