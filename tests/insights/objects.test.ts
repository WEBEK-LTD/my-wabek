import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fieldKeys, newObjectKey, sanitizeObjectType, validateRecordValues, recordTitle, slugKey, importRowToValues, type ObjectField } from '../../lib/crm-objects/core'
import { sanitizeFieldDefinition } from '../../lib/crm/core'

test('slug keys', () => {
  assert.equal(slugKey('Booking unit'), 'booking_unit')
  assert.equal(slugKey('Café Été'), 'cafe_ete')
  assert.equal(slugKey('عقار'), 'object')
  assert.equal(slugKey('3D printer'), 'x3d_printer')
})

test('object type: fields reuse the CRM custom-field types', () => {
  const r = sanitizeObjectType({
    label: 'Property', label_plural: 'Properties', icon: 'home',
    fields: [
      { label: 'Address', type: 'text', required: true },
      { key: 'price', label: 'Price', type: 'currency', currency: 'sar' },
      { key: 'kind', label: 'Kind', type: 'select', options: ['Villa', 'Flat', 'Villa'] },
    ],
    relations: { contact: true, company: 'yes' },
  })
  assert.ok(r.ok)
  if (!r.ok) return
  assert.equal(r.values.key, 'property')
  assert.equal(r.values.primary_field, 'address')
  assert.deepEqual(r.values.relations, { contact: true, company: false, deal: false })
  assert.equal(r.values.fields![1].currency, 'SAR')
  assert.deepEqual(r.values.fields![2].options, ['Villa', 'Flat'])
  assert.equal(r.values.fields![0].required, true)
  assert.equal(sanitizeObjectType({ label: 'X', fields: [] }).ok, false)
  const dup = sanitizeObjectType({ label: 'X', fields: [{ key: 'a', label: 'A', type: 'text' }, { key: 'a', label: 'B', type: 'text' }] })
  assert.deepEqual(dup, { ok: false, error: 'duplicate_field', field: 'a' })
  assert.equal(sanitizeObjectType({ label: 'X', fields: [{ key: 'a', label: 'A', type: 'blob' }] }).ok, false)
  const p = sanitizeObjectType({ label: 'New name' }, true)
  assert.ok(p.ok && p.values.key === undefined && p.values.label === 'New name')
})

test('object fields may be called Name, Phone and Email, contact fields may not', () => {
  const r = sanitizeObjectType({ label: 'Property', fields: [{ label: 'Name', type: 'text' }, { label: 'Phone', type: 'text' }, { key: 'email', label: 'E-mail', type: 'text' }] })
  assert.deepEqual(r.ok && [r.values.fields!.map(f => f.key), r.values.primary_field], [['name', 'phone', 'email'], 'name'])
  if (r.ok) assert.deepEqual(validateRecordValues(r.values.fields!, { name: 'Villa 4', phone: '1' }), { ok: true, values: { name: 'Villa 4', phone: '1' } })
  for (const key of ['name', 'Phone', 'email', 'constructor']) assert.deepEqual(sanitizeFieldDefinition({ key, label: 'x', type: 'text' }), { ok: false, error: 'reserved_key' })
  assert.deepEqual(sanitizeObjectType({ label: 'X', fields: [{ key: 'constructor', label: 'C', type: 'text' }] }), { ok: false, error: 'invalid_field', field: 'constructor' })
})

test('keys of new fields and objects', () => {
  const first = (label: string, n: number) => { const out: string[] = []; for (const k of fieldKeys(label)) { out.push(k); if (out.length === n) return out } return out }
  assert.deepEqual(first('Price', 3), ['price', 'price_2', 'price_3'])
  assert.deepEqual(first('السعر', 3), ['field_1', 'field_2', 'field_3'])
  assert.deepEqual(first('x'.repeat(60), 2), ['x'.repeat(40), `${'x'.repeat(36)}_2`])
  assert.equal(newObjectKey('عقار', []), 'object')
  assert.equal(newObjectKey('سيارة', ['object', 'object_2', 'property']), 'object_3')
  assert.equal(newObjectKey('شقة VIP', ['vip']), 'vip_2')
  assert.equal(newObjectKey('Property', ['property']), 'property') // refused: it exists already
})

test('the title field can be marked instead of named', () => {
  const r = sanitizeObjectType({ label: 'X', fields: [{ label: 'Code', type: 'text' }, { label: 'Owner', type: 'text', primary: true }] })
  assert.equal(r.ok && r.values.primary_field, 'owner')
  assert.equal(r.ok && 'primary' in r.values.fields![1], false)
})

const fields: ObjectField[] = [
  { key: 'address', label: 'Address', type: 'text', options: [], currency: null, required: true },
  { key: 'price', label: 'Price', type: 'currency', options: [], currency: 'SAR', required: false },
  { key: 'ready', label: 'Ready on', type: 'date', options: [], currency: null, required: false },
  { key: 'kind', label: 'Kind', type: 'select', options: ['Villa', 'Flat'], currency: null, required: false },
]

test('record values are validated and normalised', () => {
  const ok = validateRecordValues(fields, { address: ' Olaya St ', price: '1,250,000', ready: '2027-03-01', kind: 'Villa' })
  assert.ok(ok.ok)
  if (ok.ok) {
    assert.equal(ok.values.price, '1250000.00')
    assert.equal(ok.values.address, 'Olaya St')
    assert.equal(recordTitle(fields, 'address', ok.values), 'Olaya St')
  }
  const bad = validateRecordValues(fields, { price: 'abc', ready: '2027-02-30', kind: 'Castle', color: 'red' })
  assert.ok(!bad.ok)
  if (!bad.ok) {
    const errs = Object.fromEntries(bad.errors.map(e => [e.field, e.error]))
    assert.deepEqual(errs, { price: 'not_a_number', ready: 'not_a_date', kind: 'not_an_option', color: 'unknown_field', address: 'required' })
  }
  const patch = validateRecordValues(fields, { kind: '' }, { address: 'A', kind: 'Flat' })
  assert.ok(patch.ok && patch.values.kind === undefined && patch.values.address === 'A')
})

test('import rows match keys or labels', () => {
  assert.deepEqual(importRowToValues(fields, { Address: 'X', PRICE: '10', other: 'y', 'Ready on': '' }), { address: 'X', price: '10' })
})
