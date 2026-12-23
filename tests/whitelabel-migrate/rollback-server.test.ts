// Rolling back an import against an in-memory PostgREST: what is counted before
// confirming, what is deleted, what stays because it is in use.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'

const OWNER = randomUUID()
const finished = new Date(Date.now() - 86400_000).toISOString()
let db: FakeDb
let server: typeof import('../../lib/integrations/import-server')
let scope: typeof import('../../lib/governance/scope')
let client: ReturnType<typeof import('../../lib/supabase').supabaseAdmin>
const deleteCalls: Row[] = []
/** Time a delete takes, on the clock the code sees. */
let slowMs = 0
let skew = 0

const tables: Record<string, Row[]> = {
  users: [{ id: OWNER, plan_id: 'biz' }], plans: [{ id: 'biz', name: 'Business', allow_backups: true }], system_settings: [], governance_settings: [],
  contacts: [], contact_import_jobs: [], contact_import_items: [], crm_notes: [], messages: [],
}
const inUse = (ids: unknown) => (ids as string[]).filter(id => tables.messages.some(m => m.contact_id === id))

before(async () => {
  db = await startFakeDb(tables, { rpc: {
    // Migration 445, with messages as the only sign of life.
    crm_contacts_in_use: a => inUse(a.p_ids),
    contact_import_delete: a => {
      deleteCalls.push(a)
      skew += slowMs
      const used = inUse(a.p_ids)
      const gone = (a.p_ids as string[]).filter(id => !used.includes(id))
      tables.contacts = tables.contacts.filter(c => !gone.includes(String(c.id)))
      for (const i of tables.contact_import_items) if (gone.includes(String(i.contact_id))) i.contact_id = null
      return gone.length
    },
  } })
  process.env.NEXT_PUBLIC_SUPABASE_URL = db.url
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test'
  server = await import('../../lib/integrations/import-server')
  scope = await import('../../lib/governance/scope')
  client = (await import('../../lib/supabase')).supabaseAdmin()
})
after(async () => { await db.close() })

function batch(created: number, chatted: number): { job: string; ids: string[] } {
  const job = randomUUID()
  tables.contact_import_jobs.push({ id: job, user_id: OWNER, status: 'done', dry_run: false, finished_at: finished, rolled_back_at: null, rollback_result: null })
  const ids = Array.from({ length: created }, () => randomUUID())
  ids.forEach((id, i) => {
    tables.contacts.push({ id, user_id: OWNER, phone: `96650000${i}`, name: 'N', email: null, tags: ['wrong'], variables: {}, updated_at: finished })
    tables.contact_import_items.push({ id: randomUUID(), job_id: job, user_id: OWNER, contact_id: id, note_id: null, action: 'created', before: null })
    if (i < chatted) tables.messages.push({ id: randomUUID(), user_id: OWNER, contact_id: id, direction: 'inbound' })
  })
  return { job, ids }
}
const jobRow = (id: string) => tables.contact_import_jobs.find(j => j.id === id)!

test('the counts are shown first, then contacts with messages stay', async () => {
  const { job, ids } = batch(5, 2)
  const changed = randomUUID()
  tables.contacts.push({ id: changed, user_id: OWNER, phone: '966511111111', name: 'Mona', email: null, tags: ['vip', 'wrong', 'bot'], variables: {}, updated_at: finished })
  tables.contact_import_items.push({ id: randomUUID(), job_id: job, user_id: OWNER, contact_id: changed, note_id: null, action: 'updated', before: { name: 'Mona', email: null, tags: ['vip'], variables: {}, set: { tags: ['vip', 'wrong'] } } })

  const preview = await server.rollbackImport(client, OWNER, job, OWNER, { preview: true, access: scope.FULL_ACCESS })
  assert.deepEqual(preview, { deleted: 3, restored: 1, notes: 0, kept: 2, done: true, bin_days: 30 })
  assert.equal(tables.contacts.length, 6)
  assert.equal(deleteCalls.length, 0)
  assert.equal(jobRow(job).status, 'done')

  const r = await server.rollbackImport(client, OWNER, job, OWNER, { access: scope.FULL_ACCESS })
  assert.deepEqual(r, preview)
  assert.deepEqual(deleteCalls.map(c => c.p_bin_days), [30])
  assert.deepEqual(tables.contacts.map(c => c.id).sort(), [ids[0], ids[1], changed].sort())
  assert.deepEqual(tables.contacts.find(c => c.id === changed)!.tags, ['vip', 'bot'])
  assert.equal(jobRow(job).status, 'rolled_back')
  assert.deepEqual(jobRow(job).rollback_result, { deleted: 3, restored: 1, notes: 0, kept: 2 })
  await assert.rejects(server.rollbackImport(client, OWNER, job, OWNER, { access: scope.FULL_ACCESS }), { code: 'rollback_already' })
})

test('a very large batch stops in time and the next call goes on', async () => {
  const { job } = batch(700, 0)
  const now = Date.now
  Date.now = () => now() + skew
  slowMs = 10_000
  let first
  try { first = await server.rollbackImport(client, OWNER, job, OWNER, { access: scope.FULL_ACCESS }) } finally { Date.now = now; slowMs = 0 }
  assert.deepEqual([first.done, first.deleted], [false, 600])
  assert.equal(jobRow(job).status, 'done')
  const second = await server.rollbackImport(client, OWNER, job, OWNER, { access: scope.FULL_ACCESS })
  assert.deepEqual([second.done, second.deleted, second.kept], [true, 700, 0])
  assert.equal(jobRow(job).status, 'rolled_back')
})

test('an import cut off before it noted down its last contacts takes those back too', async () => {
  const { job, ids } = batch(2, 0)
  const created = new Date(Date.now() - 3 * 3600_000).toISOString()
  Object.assign(jobRow(job), { status: 'running', finished_at: null, created_at: created })
  const lost = randomUUID()
  tables.contacts.push({ id: lost, user_id: OWNER, phone: '966577777777', name: 'N', email: null, tags: [], variables: {}, source: 'import', source_detail: { from: 'csv', job_id: job }, created_at: created, updated_at: created })
  for (const c of tables.contacts) if (ids.includes(String(c.id))) c.updated_at = created
  assert.equal((await server.rollbackImport(client, OWNER, job, OWNER, { preview: true, access: scope.FULL_ACCESS })).deleted, 3)
  assert.equal(tables.contact_import_items.some(i => i.contact_id === lost), false, 'looking changes nothing')
  assert.equal((await server.rollbackImport(client, OWNER, job, OWNER, { access: scope.FULL_ACCESS })).deleted, 3)
  assert.equal(tables.contacts.some(c => c.id === lost), false)
})
