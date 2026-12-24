// Team members through the API routes (session → route → database stand-in):
// what a member limited to one WhatsApp number (Team → Inboxes) gets about a
// customer who also wrote to another number, who gets new work, and what happens
// to settings and records when someone leaves.
import test, { after, before, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'

const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'
const owner = randomUUID(), limited = randomUUID(), contact = randomUUID()
const onA = randomUUID(), onB = randomUUID(), fileA = randomUUID(), fileB = randomUUID(), upload = randomUUID()

// The second account: `agent` works on every number, `onlyB` on B2, `reader` may
// look at everything, `books` has no inbox and no CRM, `gone` is suspended.
const A2 = '33333333-3333-4333-8333-333333333333'
const B2 = '44444444-4444-4444-8444-444444444444'
const boss = randomUUID(), agent = randomUUID(), onlyB = randomUUID(), reader = randomUUID(), books = randomUUID(), gone = randomUUID()
const team = randomUUID(), rule = randomUUID(), stage = randomUUID(), pipeline = randomUUID()
const can = (areas: Row) => ({ preset: 'custom', areas })

let db: FakeDb
let signToken: typeof import('../../lib/auth').signToken

const tables: Record<string, Row[]> = {
  users: [
    { id: owner, plan_id: 'biz', sub_account_of: null }, { id: limited, plan_id: null, sub_account_of: owner },
    { id: boss, plan_id: 'biz', sub_account_of: null }, ...[agent, onlyB, reader, books].map(id => ({ id, plan_id: null, sub_account_of: boss })),
  ].map(u => ({ ...u, email: `${u.id.slice(0, 8)}@example.com`, role: 'user', is_active: true, token_version: 0, otp_mode: 'disabled' })),
  plans: [{
    id: 'biz', name: 'Business', allow_contact_files: true, max_file_storage_mb: -1, allow_crm: true, max_open_deals: -1, allow_record_scopes: true,
    allow_lead_assignment: true, allow_routing_rules: true, allow_noreply_alerts: true,
  }],
  contacts: [{ id: contact, user_id: owner, phone: '966500000001', name: 'Customer', created_at: '2026-01-01T00:00:00Z' }],
  whatsapp_instances: [{ id: A, user_id: owner, status: 'connected' }, { id: B, user_id: owner, status: 'connected' }],
  team_members: [
    { owner_id: owner, user_id: limited, role: 'admin', permissions: null, numbers_limited: true },
    { owner_id: boss, user_id: agent, role: 'agent', permissions: can({ inbox: 'edit', crm: 'edit' }) },
    { owner_id: boss, user_id: onlyB, role: 'agent', permissions: can({ inbox: 'edit', crm: 'edit' }), numbers_limited: true },
    { owner_id: boss, user_id: reader, role: 'viewer', permissions: null },
    { owner_id: boss, user_id: books, role: 'agent', permissions: can({ reports: 'edit' }) },
    { owner_id: boss, user_id: gone, role: 'agent', permissions: null, status: 'suspended' },
  ].map(m => ({ id: randomUUID(), status: 'active', numbers_limited: false, ...m })),
  messages: [
    { id: onA, instance_id: A, direction: 'inbound', content: 'to A', created_at: '2026-01-02T00:00:00Z' },
    { id: onB, instance_id: B, direction: 'inbound', content: 'to B', created_at: '2026-01-03T00:00:00Z' },
  ].map(m => ({ ...m, user_id: owner, contact_id: contact, type: 'text', status: 'received' })),
  // 'messages.instance_id': the joined column, as PostgREST filters it.
  contact_files: [
    { id: fileA, source: 'chat', message_id: onA, 'messages.instance_id': A, created_at: '2026-01-02T00:00:00Z' },
    { id: fileB, source: 'chat', message_id: onB, 'messages.instance_id': B, created_at: '2026-01-03T00:00:00Z' },
    { id: upload, source: 'upload', message_id: null, created_at: '2026-01-01T00:00:00Z' },
  ].map(f => ({ ...f, user_id: owner, contact_id: contact, name: 'file.pdf', mime_type: 'application/pdf', size_bytes: 1, category: 'document', storage_path: null, external_url: 'https://files.example.com/f.pdf' })),
  team_member_instances: [], system_settings: [], sub_accounts: [], conversation_assignments: [],
  crm_pipelines: [{ id: pipeline, user_id: boss, name: 'Sales', is_default: true, position: 0 }],
  crm_stages: [{ id: stage, user_id: boss, pipeline_id: pipeline, name: 'New', position: 0, probability: 10, kind: 'open' }],
  crm_deals: [], crm_deal_activities: [], crm_automation_settings: [], crm_routing_rules: [], crm_assignment_log: [],
  crm_member_presence: [], crm_member_shifts: [], crm_noreply_watch: [], crm_branch_members: [],
  governance_teams: [], governance_team_members: [], governance_member_scopes: [], governance_settings: [],
  notifications: [], mobile_push_tokens: [], api_keys: [], webhooks: [],
}

before(async () => {
  db = await startFakeDb(tables)
  process.env.NEXT_PUBLIC_SUPABASE_URL = db.url
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test'
  process.env.JWT_SECRET = 'limited-member-test-secret-0123456789abcdef'
  signToken = (await import('../../lib/auth')).signToken
})
after(async () => { await db.close() })
beforeEach(() => {
  tables.team_member_instances = [{ member_user_id: limited, instance_id: A }, { member_user_id: onlyB, instance_id: B2 }]
  tables.crm_automation_settings = [{ user_id: boss, assign_enabled: true, assign_pool: [], noreply_enabled: true, rr_cursor: null }]
  tables.crm_routing_rules = []
  tables.conversation_assignments = []
  tables.crm_deals = []
})

type Handler = (req: never, res: never) => unknown
async function call(handler: Handler, as: string, query: Row, method = 'GET', body: Row = {}): Promise<{ status: number; body: Row; to?: string }> {
  const token = await signToken({ userId: as, email: 'x@example.com', role: 'user', tv: 0 } as never)
  const out: { status: number; body: Row; to?: string } = { status: 0, body: {} }
  const res = {
    status(s: number) { out.status = s; return res }, json(b: Row) { out.body = b; return res },
    redirect(s: number, to: string) { out.status = s; out.to = to; return res }, setHeader() { return res }, getHeader() { return undefined },
  }
  await handler({ method, headers: { authorization: `Bearer ${token}` }, cookies: {}, query, body, socket: {}, url: '/api/x' } as never, res as never)
  return out
}
const ids = (rows: unknown) => (rows as Row[]).map(r => r.id)

test('contact page: only the messages on the member’s numbers', async () => {
  const handler = (await import('../../pages/api/contacts/[id]')).default as Handler
  const all = await call(handler, owner, { id: contact })
  assert.deepEqual([all.status, ids(all.body.messages), all.body.last_instance_id], [200, [onB, onA], B])
  const own = await call(handler, limited, { id: contact })
  assert.deepEqual([own.status, ids(own.body.messages), own.body.last_instance_id], [200, [onA], A])
  // Their last number was deleted: nothing, not everything.
  tables.team_member_instances = []
  const none = await call(handler, limited, { id: contact })
  assert.deepEqual([none.status, none.body.messages, none.body.last_instance_id], [200, [], null])
})

test('customer files: media of a chat on another number is neither listed nor opened', async () => {
  const list = (await import('../../pages/api/crm/files/index')).default as Handler
  const open = (await import('../../pages/api/crm/files/[id]/download')).default as Handler
  assert.deepEqual(ids((await call(list, owner, { contact_id: contact })).body.files), [fileB, fileA, upload])
  assert.deepEqual(ids((await call(list, limited, { contact_id: contact })).body.files), [fileA, upload])
  assert.equal((await call(open, owner, { id: fileB })).status, 302)
  assert.equal((await call(open, limited, { id: fileA })).status, 302)
  assert.equal((await call(open, limited, { id: upload })).status, 302)
  assert.equal((await call(open, limited, { id: fileB })).status, 404)
})

/* ── Someone leaves ──────────────────────────────────────────────── */

test('removing a member takes them out of the settings; their deals keep the name', async () => {
  const handler = (await import('../../pages/api/team/[id]')).default as Handler
  const former = randomUUID(), member = randomUUID(), other = randomUUID()
  tables.users.push({ ...tables.users.find(u => u.id === agent), id: former })
  tables.team_members.push({ id: member, owner_id: boss, user_id: former, status: 'active', role: 'agent', permissions: null, numbers_limited: false })
  tables.governance_teams = [{ id: team, user_id: boss, name: 'Sales', lead_id: former }, { id: other, user_id: boss, name: 'Support', lead_id: agent }]
  tables.governance_team_members = [former, agent].map(id => ({ team_id: team, user_id: boss, member_id: id }))
  tables.governance_member_scopes = [former, agent].map(id => ({ user_id: boss, member_id: id, scope: 'own' }))
  tables.crm_branch_members = [former, agent].map(id => ({ user_id: boss, member_id: id }))
  Object.assign(tables.crm_automation_settings[0], { assign_pool: [former, agent], escalate_to: former })
  tables.crm_routing_rules = [{ id: rule, user_id: boss, target_members: [former] }]
  tables.crm_deals = [{ id: randomUUID(), user_id: boss, owner_member_id: former, status: 'open' }]

  assert.equal((await call(handler, boss, { id: member }, 'DELETE')).status, 200)
  assert.equal(tables.team_members.some(m => m.user_id === former), false)
  assert.deepEqual(tables.governance_teams.map(t => t.lead_id), [null, agent])
  for (const t of ['governance_team_members', 'governance_member_scopes', 'crm_branch_members']) assert.deepEqual(tables[t].map(r => r.member_id), [agent], t)
  assert.deepEqual([tables.crm_automation_settings[0].assign_pool, tables.crm_automation_settings[0].escalate_to], [[agent], null])
  assert.deepEqual(tables.crm_routing_rules[0].target_members, [])
  assert.equal(tables.crm_deals[0].owner_member_id, former)
})

test('settings that name someone who left are shown and saved without them', async () => {
  const settings = (await import('../../pages/api/crm/automation/settings')).default as Handler
  Object.assign(tables.crm_automation_settings[0], { assign_pool: [gone, agent], escalate_to: gone })
  const shown = (await call(settings, boss, {})).body.settings as Row
  assert.deepEqual([shown.assign_pool, shown.escalate_to], [[agent], null])
  // The form of a page opened before they left.
  const put = await call(settings, boss, {}, 'PUT', { assign_enabled: false, assign_pool: [gone, agent], escalate_to: gone })
  const saved = put.body.settings as Row
  assert.deepEqual([put.status, saved.assign_enabled, saved.assign_pool, saved.escalate_to], [200, false, [agent], null])

  const routing = (await import('../../pages/api/crm/automation/routing/[id]')).default as Handler
  tables.crm_routing_rules = [{ id: rule, user_id: boss, name: 'English', match_type: 'language', match_config: { languages: ['en'] }, target_members: [gone] }]
  assert.deepEqual((await call(routing, boss, { id: rule }, 'PATCH', { target_members: [gone] })).body.fields, [{ field: 'target_members', code: 'required' }])
  assert.equal((await call(routing, boss, { id: rule }, 'PATCH', { target_members: [gone, agent] })).status, 200)
  assert.deepEqual(tables.crm_routing_rules[0].target_members, [agent])
})

test('a record access team still saves when a member or the lead is suspended', async () => {
  const page = (await import('../../pages/api/governance/record-access/index')).default as Handler
  const save = (await import('../../pages/api/governance/record-access/teams/[id]')).default as Handler
  tables.governance_teams = [{ id: team, user_id: boss, name: 'Sales', lead_id: gone, governance_team_members: [{ member_id: gone }, { member_id: agent }] }]
  tables.governance_team_members = [gone, agent].map(id => ({ team_id: team, user_id: boss, member_id: id }))
  const [shown] = (await call(page, boss, {})).body.teams as Row[]
  assert.deepEqual([shown.lead_id, shown.member_ids], [null, [agent]])
  assert.equal((await call(save, boss, { id: team }, 'PUT', { name: 'Riyadh', lead_id: gone, member_ids: [gone, agent] })).status, 200)
  assert.deepEqual([tables.governance_teams[0].name, tables.governance_teams[0].lead_id], ['Riyadh', null])
  assert.deepEqual(tables.governance_team_members.map(m => m.member_id), [agent])
})

test('a deal and a task keep the person who left, but cannot be given to one', async () => {
  const deals = (await import('../../pages/api/crm/deals/[id]/index')).default as Handler
  const tasks = (await import('../../pages/api/crm/tasks/[id]')).default as Handler
  const former = randomUUID(), theirs = randomUUID(), mine = randomUUID()
  const deal = { user_id: boss, pipeline_id: pipeline, stage_id: stage, title: 'Deal', value: 100, currency: 'SAR', status: 'open', position: 1024, contact_id: null }
  tables.crm_deals = [{ ...deal, id: theirs, owner_member_id: former }, { ...deal, id: mine, owner_member_id: agent }]
  assert.equal((await call(deals, boss, { id: theirs }, 'PUT', { value: 500, owner_member_id: former })).status, 200)
  assert.equal((await call(deals, boss, { id: mine }, 'PUT', { value: 500, owner_member_id: former })).status, 400)
  assert.deepEqual(tables.crm_deals.map(d => [d.value, d.owner_member_id]), [[500, former], [100, agent]])

  tables.crm_tasks = [{ id: theirs, user_id: boss, title: 'Call', status: 'open', assignee_id: former }, { id: mine, user_id: boss, title: 'Call', status: 'open', assignee_id: agent }]
  assert.equal((await call(tasks, boss, { id: theirs }, 'PATCH', { title: 'Call back', assignee_id: former })).status, 200)
  assert.equal((await call(tasks, boss, { id: mine }, 'PATCH', { assignee_id: former })).status, 400)
  assert.deepEqual(tables.crm_tasks.map(x => [x.title, x.assignee_id]), [['Call back', former], ['Call', agent]])
})

/* ── Who gets new work ───────────────────────────────────────────── */

const text = 'Hello, what is the price?'
const convs = (rows: Row[]) => rows.map(r => ({ id: randomUUID(), owner_id: boss, contact_id: randomUUID(), status: 'open', priority: null, ...r }))
const planAndDb = async () => {
  const { planCache, loadSettings } = await import('../../lib/crm-automation/server')
  const { supabaseAdmin } = await import('../../lib/supabase')
  return { planOf: planCache(), settings: () => loadSettings(supabaseAdmin(), boss), client: supabaseAdmin() }
}

/** Everyone who got one of the next `n` new conversations of a number (null: it stayed unassigned). */
async function newChats(instanceId: string | null, n = 6) {
  const { routeConversation } = await import('../../lib/crm-automation/assignment')
  const { planOf, settings, client } = await planAndDb()
  const got = new Set<string | null>()
  for (let i = 0; i < n; i++) {
    const [conversation] = convs([{ instance_id: instanceId, assigned_to: null }]) as never[]
    tables.conversation_assignments.push(conversation)
    got.add((await routeConversation({ db: client, ownerId: boss, plan: await planOf(boss), settings: await settings(), conversation, contact: null, text, fromAd: false })).assignedTo)
  }
  return got
}

test('new conversations go to people who can answer on that number', async () => {
  assert.deepEqual(await newChats(A2), new Set([boss, agent]))
  assert.deepEqual(await newChats(B2), new Set([boss, agent, onlyB]))
  assert.deepEqual(await newChats(null), new Set([boss, agent])) // the number was deleted
  tables.crm_automation_settings[0].assign_pool = [reader, books, onlyB]
  assert.deepEqual(await newChats(A2), new Set([null]))
  assert.deepEqual(await newChats(B2), new Set([onlyB]))
})

test('people who left: a rule for them is skipped, a pool of them means nobody was chosen', async () => {
  const forThem = { user_id: boss, is_active: true, match_type: 'language', match_config: { languages: ['en'] }, strategy: 'round_robin' }
  tables.crm_routing_rules = [{ id: rule, position: 1, target_members: [gone], ...forThem }, { id: randomUUID(), position: 2, target_members: [onlyB], ...forThem }]
  tables.crm_automation_settings[0].assign_pool = [gone]
  assert.deepEqual(await newChats(B2), new Set([onlyB]))
  assert.deepEqual(await newChats(A2), new Set([boss, agent]))
})

test('new deals go to people who can edit the CRM', async () => {
  const { assignNewDeal } = await import('../../lib/crm-automation/assignment')
  const { planOf, client } = await planAndDb()
  const got = new Set<string | null>()
  for (let i = 0; i < 6; i++) {
    const id = randomUUID()
    tables.crm_deals.push({ id, user_id: boss, owner_member_id: null, status: 'open' })
    got.add(await assignNewDeal(client, boss, await planOf(boss), id))
  }
  assert.deepEqual(got, new Set([boss, agent, onlyB]))
})

test('work of someone who left: a number nobody can take over does not hold back the rest', async () => {
  const { reassignLeavers } = await import('../../lib/crm-automation/assignment')
  const { planOf, settings, client } = await planAndDb()
  tables.crm_automation_settings[0].assign_pool = [onlyB]
  tables.conversation_assignments = convs([
    { instance_id: A2, assigned_to: gone, updated_at: '2026-01-03' }, { instance_id: B2, assigned_to: gone, updated_at: '2026-01-02' },
    { instance_id: B2, assigned_to: reader, updated_at: '2026-01-01' },
  ])
  tables.crm_deals = [{ id: randomUUID(), user_id: boss, owner_member_id: gone, status: 'open' }]
  assert.equal(await reassignLeavers(client, boss, await planOf(boss), await settings(), 1), 2)
  assert.deepEqual(tables.conversation_assignments.map(c => c.assigned_to), [gone, onlyB, reader])
  assert.equal(tables.crm_deals[0].owner_member_id, onlyB)
})

test('no reply: the owner is alerted when the person cannot open the conversation', async () => {
  const { runNoReplyAlerts } = await import('../../lib/crm-automation/noreply')
  const { planOf, client } = await planAndDb()
  const past = new Date(Date.now() - 3600_000).toISOString()
  tables.conversation_assignments = convs([{ instance_id: A2, assigned_to: books }, { instance_id: A2, assigned_to: onlyB }, { instance_id: B2, assigned_to: onlyB }])
  tables.crm_noreply_watch = tables.conversation_assignments.map(c => ({
    conversation_id: c.id, user_id: boss, contact_id: c.contact_id, instance_id: c.instance_id, waiting_since: past, alert_due_at: past, alerted_at: null, escalated_at: null,
  }))
  assert.equal((await runNoReplyAlerts(client, planOf, Date.now() + 5000)).alerts, 3)
  assert.deepEqual(tables.crm_noreply_watch.map(w => w.alerted_to), [boss, boss, onlyB])
})
