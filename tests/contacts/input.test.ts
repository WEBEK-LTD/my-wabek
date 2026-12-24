// Phone numbers and e-mail addresses typed in a form, read from a file or sent by the
// app: every way of writing the same number gives the same contact, and what cannot be
// a full number is refused with a reason.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import * as app from '../../mobile/src/lib/contact-input'
import { cleanEmail, contactFieldError, isEmail } from '../../lib/contact-input'
import { checkRows } from '../../lib/contacts-import'
import { importParts } from '../../lib/import-parts'
import { classify, planImport, type ExistingContact } from '../../lib/integrations/import'
import { normalizePhone, phoneProblem } from '../../lib/integrations/util'

test('the same number in every spelling', () => {
  for (const typed of ['+966 50 123 4567', '00966501234567', '966-50-123-4567', '(+966) 50 1234567', '‎+966501234567', '٩٦٦٥٠١٢٣٤٥٦٧', '۰۰۹۶۶۵۰۱۲۳۴۵۶۷', ' 966501234567 ']) {
    assert.equal(normalizePhone(typed), '966501234567', typed)
    assert.equal(phoneProblem(typed), null, typed)
    assert.equal(app.fullPhone(typed), '966501234567', typed)
  }
  assert.equal(normalizePhone('+44 (0)20 7946 0958'), '442079460958')
})

test('a local number needs a country code', () => {
  assert.equal(phoneProblem('0501234567'), 'local_phone')
  assert.equal(app.fullPhone('0501234567'), '')
  for (const typed of ['0501234567', '501234567', '050 123 4567', '٠٥٠١٢٣٤٥٦٧']) assert.equal(normalizePhone(typed, '966'), '966501234567', typed)
  // Full numbers of another country stay as they are.
  assert.equal(normalizePhone('00201001234567', '966'), '201001234567')
  assert.equal(normalizePhone('+905551234567', '966'), '905551234567')
  assert.equal(normalizePhone('201001234567', '966'), '201001234567')
})

test('numbers that Excel shortened are never saved', () => {
  for (const typed of ['9.66501E+11', '9,66501E+11', '9.66501234567E+11', '9.67e11', '٩٫٦٦٥٠١E+١١']) {
    assert.equal(normalizePhone(typed), '', typed)
    assert.equal(normalizePhone(typed, '966'), '', typed)
    assert.equal(phoneProblem(typed), 'excel_phone', typed)
  }
  assert.equal(phoneProblem('12345'), 'invalid_phone')
  assert.equal(phoneProblem('1234567890123456'), 'invalid_phone')
  assert.equal(phoneProblem('  '), 'missing_phone')
  assert.equal(phoneProblem(undefined), 'missing_phone')
})

test('an opt-out is found whichever way the number was written', async () => {
  const { phoneVariants } = await import('../../lib/wa-smart-send') // reads the database settings when it loads
  assert.ok(phoneVariants('00966501234567').includes('966501234567'))
  assert.ok(phoneVariants('+966501234567').includes('966501234567'))
  assert.ok(phoneVariants('966501234567').includes('+966501234567'))
})

test('e-mail: the forms refuse exactly what the server refuses', () => {
  const server = z.string().email().max(254)
  for (const v of ['name@example.com', 'a.b+c@sub.example.co', 'name@gmail', 'a..b@gmail.com', '.a@gmail.com', 'a.@gmail.com', 'name@gmail.com.', 'na me@example.com', 'name@exa_mple.com', "o'neil@example.com", 'x@y.z', '@example.com', `${'a'.repeat(250)}@example.com`]) {
    assert.equal(isEmail(v), server.safeParse(v).success, v)
    assert.equal(app.isEmail(v), isEmail(v), v)
  }
  for (const v of ['name@gmail.com.', ' name@gmail.com ', 'name@gmail.com,', '\u200Fname@gmail.com', 'name@gmail.com ،']) {
    assert.equal(cleanEmail(v), 'name@gmail.com', v)
    assert.equal(app.cleanEmail(v), 'name@gmail.com', v)
  }
})

test('a refused contact names the field', () => {
  const issue = (path: string) => [{ path: [path], message: 'x' }]
  assert.equal(contactFieldError(issue('email')).code, 'invalid_email')
  assert.equal(contactFieldError(issue('phone')).code, 'invalid_phone')
  assert.match(contactFieldError(issue('phone')).error, /country code/)
  assert.deepEqual(contactFieldError(issue('tags')), { error: 'Invalid data', code: 'invalid_data', field: 'tags', details: issue('tags') })
})

test('contacts file: what is imported, what is not and why', () => {
  const rows = [
    { Phone: '+966501234567', Name: 'First' }, { Phone: '9.66501E+11', Name: 'Excel' }, { Phone: '0501234567', Name: 'Local' },
    { Phone: '', Name: 'None' }, { Phone: '12', Name: 'Short' }, { Phone: '00966501234567', Name: 'Again' }, { Phone: '201001234567', Name: 'Egypt' },
  ]
  const columns = { phone: 'Phone', name: 'Name', email: '', tags: '', vars: [] }
  const r = checkRows(rows, columns, 100)
  assert.deepEqual(r.ready.map(x => [x.phone, x.name]), [['966501234567', 'Again'], ['201001234567', 'Egypt']]) // the last row of a number wins
  assert.deepEqual(r.problems, { missing_phone: 1, invalid_phone: 1, excel_phone: 1, local_phone: 1 })
  assert.equal(r.repeated, 1)
  assert.equal(r.preview.length, 5)
  assert.deepEqual([r.preview[1].phone, r.preview[1].problem], ['9.66501E+11', 'excel_phone'])

  const sa = checkRows(rows, columns, 100, '966')
  assert.equal(sa.problems.local_phone, 0)
  assert.equal(sa.repeated, 2)
  const cut = checkRows(rows, columns, 1)
  assert.deepEqual([cut.ready.length, cut.over], [1, 1])
})

test('import parts: rows in order, limited by number and by size', () => {
  const rows = Array.from({ length: 1201 }, (_, i) => ({ i }))
  const parts = importParts(rows, 500)
  assert.deepEqual(parts.map(p => p.length), [500, 500, 201])
  assert.deepEqual(parts.flat(), rows)
  const big = Array.from({ length: 10 }, () => 'ا'.repeat(1000)) // 2,000 bytes each in UTF-8
  assert.ok(importParts(big, 500, 5000).every(p => Buffer.byteLength(JSON.stringify(p)) <= 5010))
  assert.equal(importParts(big, 500, 5000).length, 5)
  assert.deepEqual(importParts([{ huge: 'x'.repeat(9000) }], 500, 5000).length, 1)
  assert.deepEqual(importParts([]), [])
})

test('CRM import plan: bad and repeated rows are found before anything is sent', () => {
  const rows = [
    { Tel: '00966501234567', Full: 'First', Note: 'not mapped' }, { Tel: '966501234567', Full: 'Again', Note: '' },
    { Tel: '9.66501E+11', Full: 'Excel', Note: '' }, { Tel: '201001234567', Full: 'Egypt', Note: '' },
  ]
  const plan = planImport(rows, { Tel: 'phone', Full: 'name', Note: 'ignore' })
  assert.equal(plan.total, 4)
  assert.deepEqual(plan.ready, [{ row: 1, data: { Tel: '00966501234567', Full: 'First' } }, { row: 4, data: { Tel: '201001234567', Full: 'Egypt' } }]) // the first row of a number is kept
  assert.deepEqual(plan.repeated.map(c => c.row), [2])
  assert.deepEqual(plan.invalid.map(c => [c.row, c.error]), [[3, 'excel_phone']])
  assert.deepEqual(plan.mapping, { Tel: 'phone', Full: 'name' })
})

test('CRM import: a contact saved with "+" or "00" is the same contact', () => {
  const saved = (id: string, phone: string): ExistingContact => ({ id, phone, name: null, email: null, tags: [], variables: {} })
  const cand = (phone: string) => ({ row: 1, phone, name: '', email: '', tags: [], vars: {} })
  assert.equal(classify([cand('966501234567')], [saved('a', '+966501234567')])[0].existingId, 'a')
  assert.equal(classify([cand('966501234567')], [saved('a', '00966501234567'), saved('b', '966501234567')])[0].existingId, 'b')
  assert.equal(classify([cand('966501234567')], [saved('a', 'x-ig-bcdefg')])[0].verdict, 'new')
})
