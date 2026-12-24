// Keys of object types and their fields are chosen by the server, against an in-memory PostgREST.
import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import { createRecord, createType, updateType, ObjectErr } from '../../lib/crm-objects/server'
import type { IbPlan } from '../../lib/insights/plan'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'

const OWNER = randomUUID()
const plan = { features: {}, limits: { max_custom_objects: 20 } } as unknown as IbPlan
const tables: Record<string, Row[]> = { crm_object_types: [], crm_object_records: [] }
let fake: FakeDb
let db: ReturnType<typeof createClient<any>> // eslint-disable-line @typescript-eslint/no-explicit-any

before(async () => {
  fake = await startFakeDb(tables, { unique: { crm_object_types: ['user_id', 'key'] }, rpc: { crm_retitle_records: () => 0 } })
  db = createClient(fake.url, 'service-role-test', { auth: { persistSession: false } })
})
beforeEach(() => { tables.crm_object_types.length = 0; tables.crm_object_records.length = 0 })
after(async () => { await fake.close() })

const text = (label: string) => ({ label, type: 'text' })
const saved = () => tables.crm_object_types[0] as { fields: Array<{ key: string; label: string }>; removed_fields?: Array<{ key: string; label: string }>; primary_field: string }
const keys = () => Object.fromEntries(saved().fields.map(f => [f.label, f.key]))
const code = async (p: Promise<unknown>) => p.then(() => 'ok', e => (e instanceof ObjectErr ? [e.code, e.extra.label] : e))

test('objects and fields with Arabic names get keys of their own', async () => {
  const a = await createType(db, OWNER, null, plan, { label: 'عقار', fields: [text('الاسم'), text('السعر'), { ...text('المدينة'), primary: true }] })
  assert.deepEqual([a.key, a.fields.map(f => f.key), a.primary_field], ['object', ['field_1', 'field_2', 'field_3'], 'field_3'])
  const b = await createType(db, OWNER, null, plan, { label: 'سيارة', fields: [text('النوع')] })
  assert.equal(b.key, 'object_2')
  // A key that was typed, or a name that gives the same one, is not changed behind the user's back.
  assert.deepEqual(await code(createType(db, OWNER, null, plan, { key: 'object', label: 'دورة', fields: [text('x')] })), ['duplicate_key', undefined])
  await createType(db, OWNER, null, plan, { label: 'Car', fields: [text('Name'), text('Constructor')] })
  assert.deepEqual((tables.crm_object_types[2].fields as Row[]).map(f => f.key), ['name', 'constructor_2'])
  assert.deepEqual(await code(createType(db, OWNER, null, plan, { label: 'Car', fields: [text('Name')] })), ['duplicate_key', undefined])
})

test('a new field never shows the values of a removed one', async () => {
  const type = await createType(db, OWNER, null, plan, { label: 'عقار', fields: [text('الاسم'), text('المالك'), text('السعر')] })
  await createRecord(db, OWNER, null, type, { values: { field_1: 'فيلا', field_2: 'سارة', field_3: '900' } })
  const [name, owner, price] = type.fields
  // The first one goes, another one comes.
  await updateType(db, OWNER, type.key, { fields: [owner, price, text('الحي')] })
  assert.deepEqual(keys(), { المالك: 'field_2', السعر: 'field_3', الحي: 'field_4' })
  assert.deepEqual(saved().removed_fields?.map(f => f.key), ['field_1'])
  // The last ones go too: no key comes back for another name.
  await updateType(db, OWNER, type.key, { fields: [owner, text('المدينة')] })
  assert.deepEqual(keys(), { المالك: 'field_2', المدينة: 'field_5' })
  // The same name and type is the same field: its values are back.
  await updateType(db, OWNER, type.key, { fields: [owner, { ...text('السعر'), primary: true }, { label: 'الاسم', type: 'number' }] })
  assert.deepEqual(keys(), { المالك: 'field_2', السعر: 'field_3', الاسم: 'field_6' })
  assert.equal(saved().primary_field, 'field_3')
  assert.deepEqual(saved().removed_fields?.map(f => f.key), ['field_5', 'field_4', name.key])
  // Other changes leave the fields and what was removed alone.
  await updateType(db, OWNER, type.key, { label: 'عقارات' })
  assert.equal(saved().removed_fields?.length, 3)
})

test('fields removed before they were remembered: a key that still has values is not used', async () => {
  const type = await createType(db, OWNER, null, plan, { label: 'عقار', fields: [text('الاسم'), text('Price')] })
  await createRecord(db, OWNER, null, type, { values: { field_1: 'فيلا', price: '5' } })
  Object.assign(tables.crm_object_records[0].values as Row, { field_2: 'old', size: '120' })
  await updateType(db, OWNER, type.key, { fields: [...type.fields, text('المدينة'), text('Size')] })
  assert.deepEqual(keys(), { الاسم: 'field_1', Price: 'price', المدينة: 'field_3', Size: 'size' })
})

test('two fields with one name are refused by name, posted keys are honoured', async () => {
  const type = await createType(db, OWNER, null, plan, { label: 'Property', fields: [text('Price')] })
  assert.deepEqual(await code(updateType(db, OWNER, type.key, { fields: [...type.fields, text('price ')] })), ['duplicate_field', 'price'])
  assert.deepEqual(await code(updateType(db, OWNER, type.key, { fields: [...type.fields, { label: 'النوع', type: 'select', options: [] }] })), ['invalid_field', 'النوع'])
  await updateType(db, OWNER, type.key, { fields: [{ key: 'cost', label: 'Cost', type: 'number' }], primary_field: 'cost' })
  assert.deepEqual([keys(), saved().primary_field, saved().removed_fields?.map(f => f.key)], [{ Cost: 'cost' }, 'cost', ['price']])
  assert.deepEqual(await code(updateType(db, OWNER, 'nothing', { fields: [text('x')] })), ['not_found', undefined])
  assert.deepEqual(await code(updateType(db, OWNER, type.key, { fields: Array.from({ length: 41 }, (_, i) => text(`f${i}`)) })), ['invalid_fields', undefined])
})
