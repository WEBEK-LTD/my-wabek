// Recycle bin and pipeline deletion through lib/governance and lib/crm against
// an in-memory PostgREST: what a copy holds, what a restore answers, and when a
// pipeline may be deleted. The database functions themselves: migrations 448, 449, 573.
import test, { after, before, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { startFakeDb, type FakeDb, type Row } from './fake-postgrest'

const OWNER = randomUUID(), MEMBER = randomUUID(), PLAIN = randomUUID()
const rpc: { name: string; args: Row }[] = []
let restoreAnswer: unknown = null
let db: FakeDb
let auditLib: typeof import('../../lib/governance/audit')
let scope: typeof import('../../lib/governance/scope')
let recycle: typeof import('../../lib/governance/recycle')
let deals: typeof import('../../lib/crm/deals')

const tables: Record<string, Row[]> = {
  users: [{ id: OWNER, email: 'owner@example.test', plan_id: 'biz' }, { id: PLAIN, email: 'plain@example.test', plan_id: 'free' }],
  plans: [{ id: 'free', name: 'Free' }, { id: 'biz', name: 'Business', allow_backups: true, allow_audit_log: true }],
  sub_accounts: [], governance_settings: [{ user_id: OWNER, recycle_bin_days: 14 }], recycle_bin: [], audit_events: [],
  contacts: [], journey_seen: [], crm_deals: [], crm_deal_activities: [], crm_notes: [], crm_pipelines: [], crm_stages: [],
}
let binDown = false
const actor = { userId: OWNER, actualUserId: OWNER, email: 'owner@example.test' } as never

before(async () => {
  db = await startFakeDb(tables, {
    rpc: {
      governance_restore_item: args => { rpc.push({ name: 'restore', args }); return restoreAnswer },
      governance_bin: args => { if (binDown) throw new Error('canceling statement due to timeout'); rpc.push({ name: 'bin', args }); return 1 },
      crm_delete_pipeline: args => { rpc.push({ name: 'pipeline', args }); return tables.crm_deals.filter(d => d.pipeline_id === args.p_pipeline).length },
    },
  })
  process.env.NEXT_PUBLIC_SUPABASE_URL = db.url
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test'
  process.env.JWT_SECRET = 'governance-test-secret-0123456789abcdef'
  auditLib = await import('../../lib/governance/audit')
  scope = await import('../../lib/governance/scope')
  recycle = await import('../../lib/governance/recycle')
  deals = await import('../../lib/crm/deals')
})
after(async () => { await db.close() })
beforeEach(() => { rpc.length = 0; tables.recycle_bin = [] })

test('a deleted record is copied by the database, for the days of the account', async () => {
  const id = randomUUID(), plain = randomUUID()
  tables.contacts.push({ id, user_id: OWNER, name: 'A', phone: '100' }, { id: plain, user_id: PLAIN, name: 'B', phone: '200' })
  await auditLib.governDelete(null, { userId: OWNER, actualUserId: MEMBER, email: '' }, 'contact', id)
  const { p_until, ...args } = rpc[0].args
  assert.deepEqual([rpc[0].name, args], ['bin', { p_user: OWNER, p_entity: 'contact', p_ids: [id], p_by: MEMBER }])
  assert.equal(Math.round((Date.parse(String(p_until)) - Date.now()) / 86400_000), 14)
  assert.equal(tables.audit_events.at(-1)!.summary, 'A · 100')
  // The copy cannot be made: the caller is told not to delete, and the audit trail stays as it is.
  const noted = tables.audit_events.length
  binDown = true
  assert.equal(await auditLib.governDelete(null, actor, 'contact', id), false)
  binDown = false
  assert.equal(tables.audit_events.length, noted)
  assert.equal(await auditLib.governDelete(null, actor, 'contact', randomUUID()), true) // nothing there
  // No recycle bin in the plan: no copy.
  assert.equal(await auditLib.governDelete(null, { userId: PLAIN, email: '' }, 'contact', plain), true)
  assert.equal(rpc.length, 1)
})

test('restore: answers of the database become the API codes', async () => {
  const id = randomUUID()
  restoreAnswer = { entity_type: 'deal', entity_id: 'd', moved_to: { pipeline: 'Main', stage: 'New' } }
  assert.deepEqual(await recycle.restoreItem(OWNER, id, MEMBER), { ...(restoreAnswer as Row), complete: true })
  restoreAnswer = { ...(restoreAnswer as Row), complete: false } // a copy from before 573
  assert.equal((await recycle.restoreItem(OWNER, id, MEMBER)).complete, false)
  assert.deepEqual(rpc[0].args, { p_user: OWNER, p_item: id, p_by: MEMBER })
  for (const [error, status] of [['not_found', 404], ['expired', 410], ['restore_conflict', 409]] as const) {
    restoreAnswer = { error }
    await assert.rejects(recycle.restoreItem(OWNER, id, MEMBER), (e: { status: number; code: string }) => e.status === status && e.code === error)
  }
})

test('recycle bin list: a page past the end shows the last one', async () => {
  tables.recycle_bin = Array.from({ length: 201 }, (_, i) => ({ id: `i${i}`, user_id: OWNER, entity_type: 'deal', deleted_at: '2026-01-01', expires_at: '2999-01-01', restored_at: null }))
  const r = await recycle.listBin(OWNER, { page: 9 })
  assert.deepEqual([r.total, r.page, r.limit], [201, 2, 200])
})

test('pipeline: refused while deals are hidden from the caller, otherwise deleted with a copy', async () => {
  const [a, b] = [randomUUID(), randomUUID()]
  tables.crm_pipelines.push({ id: a, user_id: OWNER, name: 'A', position: 0 }, { id: b, user_id: OWNER, name: 'B', position: 1 })
  tables.crm_deals.push({ id: randomUUID(), user_id: OWNER, pipeline_id: a, branch_id: 'b1' }, { id: randomUUID(), user_id: OWNER, pipeline_id: a, branch_id: 'b2' })
  await assert.rejects(deals.deletePipeline(OWNER, a, { actorId: MEMBER, viewer: { ...scope.FULL_ACCESS, limited: true, branches: ['b1'] } }),
    (e: { status: number; code: string; extra: Row }) => e.status === 403 && e.code === 'hidden_deals' && e.extra.hidden === 1)
  assert.equal(rpc.length, 0)
  assert.equal((await deals.deletePipeline(OWNER, a, { actorId: MEMBER, viewer: scope.FULL_ACCESS })).deals, 2)
  assert.deepEqual(rpc[0].args, { p_user: OWNER, p_pipeline: a, p_by: MEMBER, p_bin_days: 14 })
})

test('pipeline: a plan without a recycle bin keeps no copy, the last pipeline stays', async () => {
  const [a, b] = [randomUUID(), randomUUID()]
  tables.crm_pipelines.push({ id: a, user_id: PLAIN, name: 'A' })
  await assert.rejects(deals.deletePipeline(PLAIN, a), (e: { code: string }) => e.code === 'last_stage')
  tables.crm_pipelines.push({ id: b, user_id: PLAIN, name: 'B' })
  await deals.deletePipeline(PLAIN, a)
  assert.equal(rpc[0].args.p_bin_days, null)
})

test('deal counts: every stage is counted, not only the first 200', async () => {
  const ids = Array.from({ length: 230 }, () => randomUUID())
  tables.crm_deals.push({ id: randomUUID(), user_id: OWNER, stage_id: ids[229] })
  const counts = await deals.dealCounts(OWNER, 'stage_id', ids)
  assert.deepEqual([Object.keys(counts).length, counts[ids[229]], counts[ids[0]]], [230, 1, 0])
})
