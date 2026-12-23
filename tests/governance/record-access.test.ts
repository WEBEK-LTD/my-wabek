// Record access (lib/governance/scope.ts): what a member limited to their own
// records and branches sees of customers, conversations and messages, with a
// stand-in for the database.
import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { startFakeDb, type FakeDb, type Row } from './fake-postgrest'

const id = (n: number) => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`
const [OWNER, AGENT, OTHER, MINE, THEIRS, WAITING, N1, N2, B1, B2] = [1, 2, 3, 11, 12, 13, 21, 22, 31, 32].map(id)

let db: FakeDb, scope: typeof import('../../lib/governance/scope')
const tables: Record<string, Row[]> = {}
const agent = { userId: OWNER, actualUserId: AGENT, memberRole: 'agent' as const }

before(async () => {
  db = await startFakeDb(tables)
  Object.assign(process.env, { NEXT_PUBLIC_SUPABASE_URL: db.url, SUPABASE_SERVICE_ROLE_KEY: 'service-role-test' })
  scope = await import('../../lib/governance/scope')
})
beforeEach(() => {
  for (const k of Object.keys(tables)) delete tables[k]
  Object.assign(tables, {
    users: [{ id: OWNER, plan_id: 'p', is_active: true }], plans: [{ id: 'p', name: 'P', allow_record_scopes: true }],
    governance_settings: [{ user_id: OWNER, record_scopes_enabled: true, default_scope_agent: 'own', default_scope_viewer: 'own' }],
    governance_member_scopes: [], governance_teams: [], crm_branch_members: [], team_member_instances: [],
    team_members: [{ id: id(9), owner_id: OWNER, user_id: AGENT, role: 'agent', status: 'active', permissions: null }],
    contacts: [
      { id: MINE, user_id: OWNER, phone: '201', owner_id: AGENT, branch_id: B1 },
      { id: THEIRS, user_id: OWNER, phone: '202', owner_id: OTHER, branch_id: B1 },
      { id: WAITING, user_id: OWNER, phone: '203', owner_id: null, branch_id: B2 },
    ],
    conversation_assignments: [
      { id: id(41), owner_id: OWNER, contact_id: THEIRS, instance_id: N1, channel_account_id: null, assigned_to: OTHER },
      { id: id(42), owner_id: OWNER, contact_id: WAITING, instance_id: N1, channel_account_id: null, assigned_to: null },
    ],
    crm_deals: [{ id: id(51), user_id: OWNER, owner_member_id: OTHER, created_by: OTHER, branch_id: B1 }, { id: id(52), user_id: OWNER, owner_member_id: AGENT, created_by: OTHER, branch_id: B1 }],
  })
  scope?.forgetScopes(OWNER)
})
after(async () => { await db.close() })

test('the owner, team admins and accounts without limits see everything', async () => {
  assert.equal((await scope.recordAccess({ userId: OWNER })).limited, false)
  assert.equal((await scope.recordAccess({ ...agent, memberRole: 'admin' })).limited, false)
  assert.equal((await scope.recordAccess({ ...agent, userId: id(8) })).limited, false) // record access is off in this account
})

test('one record: own, of somebody else, waiting, unknown and none', async () => {
  const open = (entity: 'contact' | 'deal', x: string | null) => scope.outOfScope(agent, entity, x).then(r => !r)
  assert.deepEqual([await open('contact', MINE), await open('contact', THEIRS), await open('contact', WAITING)], [true, false, true])
  assert.deepEqual([await open('deal', id(51)), await open('deal', id(52))], [false, true])
  assert.equal(await open('contact', id(99)), true) // the endpoint answers "not found" itself
  assert.equal(await open('contact', null), false)
})

test('whoever has a conversation of a customer sees the customer and that conversation only', async () => {
  tables.conversation_assignments.push({ id: id(43), owner_id: OWNER, contact_id: THEIRS, instance_id: N2, channel_account_id: null, assigned_to: AGENT })
  assert.equal(await scope.outOfScope(agent, 'contact', THEIRS), false)
  const access = await scope.recordAccess(agent)
  assert.deepEqual((await scope.threadRowsInScope(access, [{ contact_id: THEIRS, instance_id: N1 }, { contact_id: THEIRS, instance_id: N2 }])).map(r => r.instance_id), [N2])
  assert.equal(await scope.recipientOutOfScope(access, { phone: '+202', instance_id: N1 }), true)
  assert.equal(await scope.recipientOutOfScope(access, { phone: '202', instance_id: N2 }), false)
  assert.ok(await scope.messageFilter(access, THEIRS))
})

test('messages of a customer of somebody else: none; people who are no customers may be written to', async () => {
  const access = await scope.recordAccess(agent)
  assert.equal(await scope.messageFilter(access, THEIRS), null)
  assert.equal(await scope.recipientOutOfScope(access, { phone: '202', instance_id: N1 }), true)
  assert.equal(await scope.recipientOutOfScope(access, { phone: '209', instance_id: N1 }), false)
})

test('a branch limits even own records, and new customers get the person and the branch', async () => {
  tables.crm_branch_members.push({ user_id: OWNER, member_id: AGENT, branch_id: B2, created_at: '2026-01-01' })
  const access = await scope.recordAccess(agent)
  assert.deepEqual([await scope.recordVisible(access, 'contact', MINE), await scope.recordVisible(access, 'contact', WAITING)], [false, true])
  assert.deepEqual(scope.newContactFields(access), { owner_id: AGENT, branch_id: B2 })
  assert.deepEqual(scope.newContactFields(await scope.recordAccess({ userId: OWNER })), {})
})

test('a key made by a member is limited like the member, the key of the owner is not', async () => {
  const key = { userId: OWNER, via: 'api_key' as const }
  assert.equal((await scope.apiRecordAccess({ ...key, createdBy: AGENT })).limited, true)
  assert.equal((await scope.apiRecordAccess({ ...key, createdBy: OWNER })).limited, false)
})

test('a campaign keeps the limit of the person who chose its audience', async () => {
  const access = await scope.recordAccess(agent), full = await scope.recordAccess({ userId: OWNER })
  const mine = scope.ownAudience<{ all: boolean; limit?: any }>(access, { all: true })
  assert.deepEqual(mine.limit.scope.memberIds, [AGENT])
  assert.deepEqual([scope.audienceInAccess(access, mine.limit), scope.audienceInAccess(access, undefined), scope.audienceInAccess(full, undefined)], [true, false, true])
  const { cleanAudienceLimit } = await import('../../lib/governance/scope-logic')
  assert.deepEqual(cleanAudienceLimit(JSON.parse(JSON.stringify(mine.limit))), mine.limit)
  assert.equal(cleanAudienceLimit({ scope: { mode: 'members', memberIds: ['x'] } }), null)
})
