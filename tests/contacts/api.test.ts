// The add, import and CRM import routes against an in-memory PostgREST.
import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { NextApiHandler, NextApiRequest, NextApiResponse } from 'next'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'

const OWNER = randomUUID()
const OTHER = randomUUID()
const tables: Record<string, Row[]> = {
  users: [], plans: [{ id: 'biz', name: 'Business', slug: 'business', max_contacts: 100, is_active: true }],
  contacts: [], contact_import_jobs: [], contact_import_items: [], webhooks: [], audit_logs: [], system_settings: [], sub_accounts: [], outgoing_webhooks: [],
}
let db: FakeDb
let contacts: NextApiHandler
let commit: NextApiHandler
/** Set to make the next look at the plan's limit fail, as a lost database connection would. */
let failLimit = false
let limit = { allowed: true, limit: -1, current: 0 }

async function call(handler: NextApiHandler, method: string, body: unknown): Promise<{ status: number; json: Record<string, any> }> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const out = { status: 200, json: {} }
  const res = {
    status(n: number) { out.status = n; return this }, json(d: Record<string, unknown>) { out.json = d; return this },
    setHeader() { return this }, end() { return this },
  }
  await handler({ method, body, query: {}, headers: {} } as unknown as NextApiRequest, res as unknown as NextApiResponse)
  return out
}
const mine = () => tables.contacts.filter(c => c.user_id === OWNER)
const saved = (phone: string, more: Row = {}) => { tables.contacts.push({ id: randomUUID(), user_id: OWNER, phone, name: null, email: null, tags: [], variables: {}, created_at: '2026-01-01T00:00:00.000Z', ...more }) }

before(async () => {
  db = await startFakeDb(tables)
  process.env.NEXT_PUBLIC_SUPABASE_URL = db.url
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test'
  const user = { userId: OWNER, actualUserId: OWNER }
  Object.defineProperty(await import('../../lib/auth'), 'requireMemberAccess', { value: async () => user })
  Object.defineProperty(await import('../../lib/middleware'), 'checkPlanLimit', { value: async () => {
    if (failLimit) { failLimit = false; throw new Error('connection lost') }
    return { ...limit, current: limit.limit > 0 ? mine().length : 0, allowed: limit.limit <= 0 || mine().length < limit.limit }
  } })
  Object.defineProperty(await import('../../lib/middleware'), 'logAction', { value: async (a: Row) => { tables.audit_logs.push(a) } })
  Object.defineProperty(await import('../../lib/outgoing-webhooks'), 'emitWebhookEvent', { value: async () => {} })
  Object.defineProperty(await import('../../lib/integrations/import-server'), 'importAuth', { value: async () => user })
  contacts = (await import('../../pages/api/contacts/index')).default
  commit = (await import('../../pages/api/integrations/import/commit')).default
})
beforeEach(() => {
  for (const t of ['contacts', 'contact_import_jobs', 'contact_import_items', 'audit_logs']) tables[t].length = 0
  limit = { allowed: true, limit: -1, current: 0 }
})
after(async () => { await db.close() })

test('add a contact: one spelling is stored, refusals name the field', async () => {
  const ok = await call(contacts, 'POST', { phone: '00966501234567', name: 'A', email: 'name@example.com.' })
  assert.equal(ok.status, 201)
  assert.deepEqual([mine()[0].phone, mine()[0].email], ['966501234567', 'name@example.com'])

  const again = await call(contacts, 'POST', { phone: '+966 50 123 4567' })
  assert.deepEqual([again.status, again.json.code, again.json.field], [409, 'contact_exists', 'phone'])
  saved('+201001234567')
  assert.equal((await call(contacts, 'POST', { phone: '201001234567' })).status, 409)

  for (const [body, code, field] of [
    [{ phone: '0501234567' }, 'invalid_phone', 'phone'], [{ phone: '12345' }, 'invalid_phone', 'phone'], [{}, 'invalid_phone', 'phone'],
    [{ phone: '9.66501E+11' }, 'invalid_phone', 'phone'], [{ phone: '966509999999', email: 'a..b@example.com' }, 'invalid_email', 'email'],
  ] as const) {
    const r = await call(contacts, 'POST', body)
    assert.deepEqual([r.status, r.json.code, r.json.field], [400, code, field])
    assert.ok(r.json.error.length > 20, 'the app 1.1.0 shows this text')
  }
  assert.equal(mine().length, 2)
})

test('contacts import: counts what it left out and updates a number saved with "+"', async () => {
  saved('+966501234567', { name: 'Old', tags: ['vip'] })
  const csv_data = ['phone,name,tags', '966501234567,,new', '00201001234567,One,', '201001234567,Two,', '9.66501E+11,Excel,', '0501234567,Local,', ',Nobody,'].join('\n')
  const r = await call(contacts, 'PUT', { csv_data })
  assert.equal(r.status, 200)
  const { inserted, updated, invalid, repeated, limited } = r.json
  assert.deepEqual({ inserted, updated, invalid, repeated, limited }, { inserted: 1, updated: 1, invalid: 3, repeated: 1, limited: 0 })
  assert.deepEqual(mine().map(c => [c.phone, c.name, c.tags]), [['+966501234567', 'Old', ['vip', 'new']], ['201001234567', 'Two', []]])
})

test('contacts import over the plan limit: refused as before, or filled up to the limit', async () => {
  saved('966500000001')
  limit.limit = 3
  const csv_data = ['phone,name', ...['966500000001', '966500000002', '966500000003', '966500000004'].map(p => `${p},N`)].join('\n')
  const refused = await call(contacts, 'PUT', { csv_data })
  assert.deepEqual([refused.status, mine().length], [403, 1])
  const r = await call(contacts, 'PUT', { csv_data, up_to_limit: true })
  assert.deepEqual([r.status, r.json.inserted, r.json.updated, r.json.limited], [200, 2, 1, 1])
  assert.deepEqual(mine().map(c => c.phone), ['966500000001', '966500000002', '966500000003'])
})

const part = (phones: string[], more: Row = {}) => ({
  rows: phones.map(p => ({ Tel: p, Mail: 'family@example.com' })), mapping: { Tel: 'phone', Mail: 'email' }, strategy: 'merge', source: 'csv', file_name: 'a.csv', ...more,
})

test('CRM import in parts: one batch with the counts of the whole file', async () => {
  saved('966500000003', { name: 'Known' })
  const first = await call(commit, 'POST', part(['966500000001', '966500000002'], { total_rows: 7, invalid_rows: 1, more: true }))
  assert.equal(first.status, 200)
  assert.equal(tables.audit_logs.length, 0)
  const job_id = first.json.job_id
  // The same e-mail in an earlier part of the file is not another customer's e-mail.
  const last = await call(commit, 'POST', part(['966500000003', '966500000004'], { job_id }))
  assert.deepEqual([last.status, last.json.job_id, last.json.batch], [200, job_id, { created: 3, updated: 1 }])
  assert.equal(tables.contact_import_jobs.length, 1)
  const job = tables.contact_import_jobs[0]
  assert.deepEqual([job.status, job.total_rows, job.created_count, job.updated_count, job.invalid_count, job.skipped_count], ['done', 7, 3, 1, 1, 2])
  assert.equal(tables.audit_logs.length, 1)
})

test('CRM import: a part that fails keeps the batch, can be undone and can go on', async () => {
  const { rollbackAllowed } = await import('../../lib/integrations/importers/rollback')
  const { json } = await call(commit, 'POST', part(['966500000001'], { total_rows: 2, more: true }))
  failLimit = true
  assert.equal((await call(commit, 'POST', part(['966500000002'], { job_id: json.job_id }))).status, 500)
  const job = tables.contact_import_jobs[0]
  assert.deepEqual([job.status, job.created_count], ['failed', 1])
  assert.equal(rollbackAllowed(job as never).ok, true)
  assert.equal((await call(commit, 'POST', part(['966500000002'], { job_id: json.job_id }))).status, 200)
  assert.deepEqual([job.status, job.error, job.created_count, job.skipped_count], ['done', null, 2, 0])
})

test('CRM import: another account\'s or an undone batch is not continued', async () => {
  const base = { source: 'csv', status: 'done', rollback_result: null, created_at: '2026-01-01T00:00:00.000Z', total_rows: 1, invalid_count: 0, created_count: 1, updated_count: 0 }
  tables.contact_import_jobs.push({ ...base, id: randomUUID(), user_id: OTHER }, { ...base, id: randomUUID(), user_id: OWNER, status: 'rolled_back' })
  for (const j of tables.contact_import_jobs.slice()) {
    const r = await call(commit, 'POST', part(['966500000009'], { job_id: j.id }))
    assert.deepEqual([r.status, r.json.code], [409, 'import_closed'])
  }
  assert.equal((await call(commit, 'POST', part(['966500000009'], { job_id: 'x' }))).status, 409)
  assert.equal(mine().length, 0)
})

test('both imports name the rows they left out, keep where the contacts came from and name new fields', async () => {
  const { sanitizeFieldDefinition } = await import('../../lib/crm/core')
  assert.equal(sanitizeFieldDefinition({ key: 'field_1', label: 'المدينة', type: 'text' }).ok, true)
  Object.defineProperty(await import('../../lib/crm/server'), 'crmPlanFor', { value: async () => ({ max_crm_custom_fields: 1 }) })
  tables.crm_field_definitions = []
  saved('966500000009', { email: 'taken@example.com' })
  limit.limit = 3
  const labels = { field_1: 'المدينة', field_2: 'over the limit' }
  const r = await call(commit, 'POST', {
    rows: [{ T: '966500000001', M: 'taken@example.com' }, { T: '966500000002', C: 'الرياض' }, { T: '966500000003' }, { T: '966500000004' }], mapping: { T: 'phone', M: 'email', C: 'var:field_1' },
    strategy: 'merge', source: 'xlsx', field_labels: labels,
  })
  assert.deepEqual(r.json.left_out, [{ row: 1, reason: 'email_match' }, { row: 4, reason: 'limited' }])
  const made = mine().find(c => c.phone === '966500000002')!
  assert.deepEqual([made.source, made.source_detail, made.variables], ['import', { from: 'xlsx', job_id: r.json.job_id }, { field_1: 'الرياض' }])
  assert.deepEqual(tables.crm_field_definitions.map(d => [d.key, d.label]), [['field_1', 'المدينة']])

  limit.limit = 4
  const csv = await call(contacts, 'PUT', { csv_data: 'phone,name\n966500000001,A\n966500000002,B\n966500000005,C', up_to_limit: true })
  assert.deepEqual(csv.json.left_out, [{ row: 3, reason: 'limited' }])
  assert.deepEqual(mine().find(c => c.phone === '966500000001')!.source_detail, { from: 'csv' })
  assert.deepEqual(mine().find(c => c.phone === '966500000002')!.source_detail, made.source_detail)
})
