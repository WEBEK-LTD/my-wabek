// CSV imports of companies and custom object records, in batches, against an in-memory PostgREST.
import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import { parseCsv } from '../../lib/crm-companies/core'
import { importCompanies } from '../../lib/crm-companies/server'
import { importRecords, type ObjectTypeRow } from '../../lib/crm-objects/server'
import { FULL_ACCESS } from '../../lib/governance/scope'
import { importBody } from '../../lib/import-rows'
import { importParts } from '../../lib/import-parts'
import type { IbPlan } from '../../lib/insights/plan'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'

const OWNER = randomUUID()
const tables: Record<string, Row[]> = { crm_companies: [], crm_object_records: [] }
let fake: FakeDb
let db: ReturnType<typeof createClient<any>> // eslint-disable-line @typescript-eslint/no-explicit-any
/** Companies another person adds between the look-up and the insert. */
let meanwhile: Row[] = []

const plan = (max_companies = -1) => ({ features: {}, limits: { max_companies } }) as unknown as IbPlan
const companies = () => tables.crm_companies.filter(c => c.user_id === OWNER)
const company = (name: string, more: Row = {}): Row => { const c = { id: randomUUID(), user_id: OWNER, name, domain: null, ...more }; tables.crm_companies.push(c); return c }
const byRow = (skipped: Array<{ row: number; error: string }>) => Object.fromEntries(skipped.map(s => [s.row, s.error]))

before(async () => {
  fake = await startFakeDb(tables, {
    unique: { crm_companies: ['user_id', 'domain'] },
    rpc: {
      crm_match_companies: ({ p_user, p_domains, p_names }) => {
        const own = tables.crm_companies.filter(c => c.user_id === p_user)
        const out = [
          ...own.filter(c => (p_domains as string[]).includes(c.domain as string)).map(c => ({ id: c.id, domain: c.domain, name_no: null })),
          ...(p_names as string[]).flatMap((n, i) => own.filter(c => String(c.name).toLowerCase() === n.toLowerCase()).slice(0, 1).map(c => ({ id: c.id, domain: null, name_no: i + 1 }))),
        ]
        tables.crm_companies.push(...meanwhile.splice(0))
        return out
      },
    },
  })
  db = createClient(fake.url, 'service-role-test', { auth: { persistSession: false } })
})
beforeEach(() => { tables.crm_companies.length = 0; tables.crm_object_records.length = 0; fake.calls.length = 0; meanwhile = [] })
after(async () => { await fake.close() })

test('companies: known ones are updated by domain or name, the others are added', async () => {
  const acme = company('Acme', { domain: 'acme.com', phone: '111', industry: 'Retail' })
  const noor = company('شركة النور')
  company('Foreign', { user_id: randomUUID(), domain: 'foreign.com' })
  const r = await importCompanies(db, OWNER, null, plan(), [
    { name: 'ACME Ltd', website: 'https://www.acme.com/about', phone: '', size: '11-50' },
    { name: 'شركة النور', phone: '222' },
    { name: 'New One', domain: 'new.com' },
    { name: 'new one', phone: '333' },
    { name: 'Other', domain: 'new.com', industry: 'Food' },
    { name: '', domain: 'x.com' },
    { name: 'Free', domain: 'gmail.com' },
    { name: 'Foreign', domain: 'foreign.com' },
  ])
  assert.deepEqual([r.created, r.updated, byRow(r.skipped)], [2, 4, { 6: 'invalid_name', 7: 'invalid_domain' }])
  assert.deepEqual([acme.name, acme.phone, acme.industry, acme.size], ['ACME Ltd', '111', 'Retail', '11-50'])
  assert.equal(noor.phone, '222')
  const added = companies().find(c => c.domain === 'new.com')!
  assert.deepEqual([added.name, added.phone, added.industry, added.source], ['Other', '333', 'Food', 'import'])
  assert.equal(companies().length, 4)
})

test('companies: 1,200 rows take a handful of requests', async () => {
  const rows = Array.from({ length: 1200 }, (_, i) => ({ name: `Company ${i}`, domain: `c${i}.com` }))
  const r = await importCompanies(db, OWNER, null, plan(), rows)
  assert.deepEqual([r.created, r.updated, r.skipped.length, companies().length], [1200, 0, 0, 1200])
  assert.ok(fake.calls.length <= 8, `${fake.calls.length} requests`)
})

test('companies: over the plan limit the new rows are left out and named, known ones are still updated', async () => {
  company('Known', { domain: 'known.com' })
  const r = await importCompanies(db, OWNER, null, plan(2), [{ name: 'A', domain: 'a.com' }, { name: 'B', domain: 'b.com' }, { name: 'Known 2', domain: 'known.com' }], { firstRow: 501 })
  assert.deepEqual([r.created, r.updated, r.skipped], [1, 1, [{ row: 502, error: 'plan_limit' }]])
  assert.equal(companies().length, 2)
})

test('companies: one refused row does not hold back the others', async () => {
  meanwhile = [{ id: randomUUID(), user_id: OWNER, name: 'Taken', domain: 'b.com' }]
  const r = await importCompanies(db, OWNER, null, plan(), [{ name: 'A', domain: 'a.com' }, { name: 'B', domain: 'b.com' }, { name: 'C' }])
  assert.deepEqual([r.created, r.updated, byRow(r.skipped)], [2, 0, { 2: 'duplicate_domain' }])
})

test('an unreachable database is an error, not a list of refused rows', async () => {
  const gone = createClient<any>('http://127.0.0.1:9', 'k', { auth: { persistSession: false } }) // eslint-disable-line @typescript-eslint/no-explicit-any
  await assert.rejects(importRecords(gone, OWNER, null, type, [{ Address: 'x' }], FULL_ACCESS))
})

const type = {
  id: randomUUID(), primary_field: 'address',
  fields: [
    { key: 'address', label: 'Address', type: 'text', options: [], currency: null, required: true },
    { key: 'field_2', label: 'السعر', type: 'number', options: [], currency: null, required: false },
  ],
} as unknown as ObjectTypeRow
const records = () => tables.crm_object_records

test('records: a part that is sent again adds nothing twice', async () => {
  const rows = Array.from({ length: 700 }, (_, i) => ({ Address: `Street ${i}`, السعر: String(i) }))
  const importKey = 'a'.repeat(64)
  const parts = importParts(rows)
  assert.deepEqual(parts.map(p => p.length), [500, 200])
  const first = await importRecords(db, OWNER, null, type, parts[0], FULL_ACCESS, { importKey, firstRow: 1 })
  assert.deepEqual([first.created, first.skipped.length], [500, 0])
  const again = await importRecords(db, OWNER, null, type, parts[0], FULL_ACCESS, { importKey, firstRow: 1 })
  assert.deepEqual([again.created, again.updated, again.skipped.length, again.skipped[0]], [0, 0, 500, { row: 1, error: 'already_imported' }])
  const second = await importRecords(db, OWNER, null, type, parts[1], FULL_ACCESS, { importKey, firstRow: 501 })
  assert.deepEqual([second.created, records().length], [200, 700])
  assert.deepEqual([records()[699].title, records()[699].values], ['Street 699', { address: 'Street 699', field_2: '699' }])
  // Another file with the same rows is another import.
  assert.equal((await importRecords(db, OWNER, null, type, rows.slice(0, 2), FULL_ACCESS, { importKey: 'b'.repeat(64) })).created, 2)
  assert.equal((await importRecords(db, OWNER, null, type, rows.slice(0, 2), FULL_ACCESS)).created, 2)
})

test('records: external_id updates, the last row of an id wins, refused rows say why', async () => {
  records().push({ id: randomUUID(), type_id: type.id, external_id: 'E1', title: 'Old', values: { address: 'Old' }, contact_id: 'keep' })
  const r = await importRecords(db, OWNER, null, type, [
    { external_id: 'E1', Address: 'New' },
    { external_id: 'E2', Address: 'First' },
    { external_id: 'E2', Address: 'Last' },
    { Address: 'Bad price', السعر: 'cheap' },
    { السعر: '5' },
    { Street: 'unknown column' },
  ], FULL_ACCESS)
  assert.deepEqual([r.created, r.updated], [1, 2])
  assert.deepEqual(r.skipped, [
    { row: 4, error: 'not_a_number', field: 'السعر' }, { row: 5, error: 'required', field: 'Address' }, { row: 6, error: 'empty' },
  ])
  assert.deepEqual(records().map(x => [x.external_id, x.title, x.contact_id]), [['E1', 'New', 'keep'], ['E2', 'Last', undefined]])
})

test('request body: a whole file or a part of one', () => {
  const csv = ['name', ...Array.from({ length: 5003 }, (_, i) => `Company ${i}`)].join('\n')
  const whole = importBody({ csv })
  assert.deepEqual([whole.fromCsv, whole.rows.length, whole.leftOut, whole.firstRow, whole.importKey], [true, 5000, 3, 1, undefined])
  const part = importBody({ rows: [{ a: 1 }, null], first_row: 501, import_key: 'c'.repeat(64) })
  assert.deepEqual([part.rows, part.firstRow, part.importKey], [[{ a: 1 }, {}], 501, 'c'.repeat(64)])
  assert.deepEqual([importBody({ rows: 'x' }).rows, importBody({ rows: [], first_row: -2, import_key: 'x' }).firstRow], [[], 1])
})

test('row numbers are those a spreadsheet shows', () => {
  const lines: number[] = []
  const rows = parseCsv('name,notes\nA,"two\nlines"\n\nB,\n,\nC,x', Infinity, lines)
  assert.deepEqual([rows.map(r => r.name), lines], [['A', 'B', 'C'], [2, 4, 6]])
})
