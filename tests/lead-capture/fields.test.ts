import test from 'node:test'
import assert from 'node:assert/strict'
import {
  defaultFields, keyFromLabel, normalizeEmail, normalizePhone, sanitizeFields, validateSubmission, welcomeMessage, type FormField,
} from '@/lib/lead-capture/core'

const base = defaultFields({ name: 'Name', phone: 'WhatsApp number', email: 'Email', message: 'Message' })

test('phone and email normalisation', () => {
  assert.equal(normalizePhone('+971 50 123 4567'), '971501234567')
  assert.equal(normalizePhone('00201001234567'), '201001234567')
  assert.equal(normalizePhone('(+44) 7700-900123'), '447700900123')
  assert.equal(normalizePhone('0501234567'), null) // local number without country code
  assert.equal(normalizePhone('12345'), null)
  assert.equal(normalizePhone('call me'), null)
  assert.equal(normalizeEmail(' Sara@Example.COM '), 'sara@example.com')
  assert.equal(normalizeEmail('nope@'), null)
  assert.equal(normalizeEmail('a@b'), null)
})

test('keyFromLabel makes unique snake_case keys', () => {
  assert.equal(keyFromLabel('Your company'), 'your_company')
  assert.equal(keyFromLabel('Company', ['company']), 'company_2')
  assert.equal(keyFromLabel('الاسم'), 'field')
  assert.equal(keyFromLabel('1st choice'), 'field_1st_choice')
})

test('sanitizeFields: defaults are valid, phone is forced required', () => {
  const f = sanitizeFields(base.map(x => (x.map === 'phone' ? { ...x, required: false } : x)))
  assert.ok(f.ok)
  if (f.ok) assert.equal(f.fields.find(x => x.map === 'phone')?.required, true)
})

test('sanitizeFields rejects bad definitions', () => {
  assert.deepEqual(sanitizeFields(base.filter(x => x.map !== 'phone')), { ok: false, error: 'phone_required' })
  assert.equal((sanitizeFields([...base, { ...base[0], key: 'name' }]) as { error: string }).error, 'duplicate_key')
  assert.equal((sanitizeFields([...base, { ...base[0], key: 'name2' }]) as { error: string }).error, 'duplicate_map')
  assert.equal((sanitizeFields([{ ...base[1] }, { ...base[0], key: 'x', type: 'number', map: 'email' }]) as { error: string }).error, 'map_type_mismatch')
  assert.equal((sanitizeFields([base[1], { key: 'c', label: 'Pick', type: 'select', options: [], map: 'none' }]) as { error: string }).error, 'invalid_options')
  assert.equal((sanitizeFields([base[1], { key: 'Bad Key', label: 'x', type: 'text', map: 'none' }]) as { error: string }).error, 'invalid_key')
  assert.equal((sanitizeFields([base[1], { key: 'x', label: 'x', type: 'text', map: 'field:bad key' }]) as { error: string }).error, 'invalid_map')
  assert.equal((sanitizeFields([base[1], { key: 'x', label: 'x', type: 'html', map: 'none' }]) as { error: string }).error, 'invalid_type')
  assert.equal((sanitizeFields(Array.from({ length: 26 }, (_, i) => ({ ...base[1], key: `k${i}` }))) as { error: string }).error, 'too_many_fields')
})

const fields: FormField[] = [
  ...base,
  { key: 'budget', label: 'Budget', type: 'number', required: false, placeholder: '', options: [], map: 'field:budget' },
  { key: 'service', label: 'Service', type: 'select', required: true, placeholder: '', options: ['Cleaning', 'Repair'], map: 'field:service' },
  { key: 'start', label: 'Start date', type: 'date', required: false, placeholder: '', options: [], map: 'note' },
  { key: 'terms', label: 'I agree', type: 'checkbox', required: true, placeholder: '', options: [], map: 'none' },
]
const defs = [{ key: 'budget', type: 'currency' as const }, { key: 'service', type: 'select' as const, options: ['Cleaning', 'Repair'] }]

test('validateSubmission maps onto contact, custom fields and note', () => {
  const r = validateSubmission(fields, {
    name: '  Sara  ', phone: '+20 100 123 4567', email: 'SARA@x.io', message: 'Call after 5', budget: '1,500', service: 'Repair',
    start: '2026-12-20', terms: true, unknown: 'ignored',
  }, defs)
  assert.ok(r.ok)
  if (!r.ok) return
  assert.deepEqual(r.result.contact, { phone: '201001234567', name: 'Sara', email: 'sara@x.io' })
  assert.deepEqual(r.result.variables, { budget: '1500.00', service: 'Repair' })
  assert.deepEqual(r.result.notes, ['Message: Call after 5', 'Start date: 2026-12-20'])
  assert.equal(r.result.data.terms, true)
  assert.equal(r.result.data.unknown, undefined)
})

test('validateSubmission reports every invalid field', () => {
  const r = validateSubmission(fields, { name: '', phone: '050', email: 'x@', budget: 'lots', service: 'Other', start: '2026-02-30', terms: false })
  assert.equal(r.ok, false)
  if (r.ok) return
  assert.deepEqual(r.errors, {
    name: 'required', phone: 'invalid_phone', email: 'invalid_email', budget: 'invalid_number', service: 'not_an_option', start: 'invalid_date', terms: 'required',
  })
})

test('validateSubmission rejects objects, long values and odd checkbox values', () => {
  const r = validateSubmission(fields, { name: { $gt: '' }, phone: '+201001234567', message: 'x'.repeat(2001), service: 'Repair', terms: 'maybe' })
  assert.equal(r.ok, false)
  if (!r.ok) assert.deepEqual(r.errors, { name: 'invalid_value', message: 'too_long', terms: 'invalid_value' })
})

test('welcome message fills the name', () => {
  assert.equal(welcomeMessage('Hi {name}, thanks for reaching out!', 'Sara'), 'Hi Sara, thanks for reaching out!')
  assert.equal(welcomeMessage('Hi {name}, thanks!', null), 'Hi, thanks!')
})

test('Arabic and Persian digits, and yes/no in the language of the account', () => {
  assert.equal(normalizePhone('+٩٦٦ ٥٠ ١٢٣ ٤٥٦٧'), '966501234567')
  assert.equal(normalizePhone('۰۰۹۸۹۱۲۳۴۵۶۷۸۹'), '989123456789')
  const r = validateSubmission(fields.map(f => (f.key === 'terms' ? { ...f, map: 'note' as const } : f)), { name: 'س', phone: '+٢٠١٠٠١٢٣٤٥٦٧', budget: '١٬٥٠٠٫٥', service: 'Repair', terms: true }, defs, { yes: 'نعم', no: 'لا' })
  assert.ok(r.ok)
  if (r.ok) assert.deepEqual([r.result.contact.phone, r.result.variables.budget, r.result.notes], ['201001234567', '1500.50', ['I agree: نعم']])
})
