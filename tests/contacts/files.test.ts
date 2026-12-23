// Contact files as people save them: Windows encodings, headers in other scripts,
// broken e-mail addresses, and which rows of the file were left out.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { decodeFile, readCsv } from '../../lib/csv-file'
import { columnKeys, fieldLabels, planImport } from '../../lib/integrations/import'
import { checkRows } from '../../lib/contacts-import'
import { safeReturnPath } from '../../lib/integrations/return-path'
import { sourceDetailText } from '../../lib/crm/source-detail'

const enc = (text: string, name: 'windows-1256' | 'windows-1254') => {
  const table = new Map(Array.from({ length: 256 }, (_, b) => [new TextDecoder(name).decode(Uint8Array.of(b)), b]))
  return Uint8Array.from(Array.from(text), c => table.get(c)!)
}

test('a file Excel saved in a Windows encoding is read, and can be read another way', () => {
  const ar = enc('الاسم,الهاتف\nمحمد أحمد,966501234567\n', 'windows-1256')
  assert.equal(decodeFile(ar, 'en').text, 'الاسم,الهاتف\nمحمد أحمد,966501234567\n')
  assert.equal(decodeFile(ar, 'en').guessed, true)
  const tr = enc('Ad,Telefon\nŞule Yılmaz Güneş,905321234567\n', 'windows-1254')
  assert.equal(decodeFile(tr, 'ar').encoding, 'windows-1254')
  assert.match(decodeFile(tr, 'tr').text, /Şule Yılmaz Güneş/)
  assert.match(decodeFile(ar, 'en', 'windows-1254').text, /^[^\u0600-\u06ff]+$/)
  const plain = decodeFile(new TextEncoder().encode('\uFEFFname\nمحمد'), 'en')
  assert.deepEqual([plain.encoding, plain.guessed], ['utf-8', false])
})

test('columns: repeated names get a number, empty lines and unnamed empty columns are passed over', () => {
  const t = readCsv('\uFEFFPhone, Name ,Phone,\n1,A,2,\n,,,\n3,B,4,\n')!
  assert.deepEqual(t.headers, ['Phone', 'Name', 'Phone_1'])
  assert.equal(t.rows.length, 2)
  assert.deepEqual([t.rows[1].Phone, t.rows[1].Phone_1], ['3', '4'])
  assert.equal(readCsv('PK\u0003\u0000\u0000'), null)
})

test('custom fields: an existing field by its name, else a key of the header, else field_N with the header as name', () => {
  const known = [{ key: 'birthday', label: 'تاريخ الميلاد' }, { key: 'field_1', label: 'المقاس' }]
  const headers = ['تاريخ الميلاد', 'المدينة', 'var_city', 'Shoe size']
  const keys: Record<string, string> = columnKeys(headers, known)
  assert.deepEqual(keys, { 'تاريخ الميلاد': 'birthday', 'المدينة': 'field_2', var_city: 'city', 'Shoe size': 'Shoe_size' })
  assert.deepEqual(fieldLabels(headers.map(h => ({ header: h, key: (keys as Record<string, string>)[h] })), known), { field_2: 'المدينة' })
})

test('a wrong e-mail address does not cost the row; left-out rows are named by their place', () => {
  const rows = [
    { p: '966501234567', e: 'not an address' }, { p: '0501234567', e: '' }, { p: '966501234567', e: 'a@b.co' }, { p: '', e: '' }, { p: '966509999999', e: 'x@y.com' },
  ]
  const plan = planImport(rows, { p: 'phone', e: 'email' })
  assert.deepEqual([plan.badEmails, plan.ready.map(r => r.row), plan.repeated.map(r => r.row)], [1, [1, 5], [3]])
  assert.deepEqual(plan.invalid.map(r => [r.row, r.error]), [[2, 'local_phone'], [4, 'missing_phone']])
  const c = checkRows(rows, { phone: 'p', name: '', email: 'e', tags: '', vars: [] }, 1)
  assert.deepEqual(c.leftOut, [{ row: 2, reason: 'local_phone' }, { row: 1, reason: 'repeated' }, { row: 4, reason: 'missing_phone' }, { row: 5, reason: 'over' }])
  assert.deepEqual([c.places, c.ready[0].email, c.badEmails], [[3], 'a@b.co', 0])
})

test('back to the page after signing in: dashboard pages only, with their query', () => {
  assert.equal(safeReturnPath('/dashboard/crm/import?source=zoho'), '/dashboard/crm/import?source=zoho')
  for (const bad of ['//evil.com', '/dashboard//evil.com', 'https://evil.com/dashboard/', '/admin/users', '/dashboard/x?next=//evil.com', '/dashboard/x#y', '/dashboard/../admin', null, 5]) assert.equal(safeReturnPath(bad), null, String(bad))
})

test('the source of an imported contact in words, without the id of the import', () => {
  assert.equal(sourceDetailText({ from: 'xlsx', job_id: 'abc' }, () => null), 'Excel')
  assert.equal(sourceDetailText({ from: 'zoho_crm' }, () => null), 'Zoho CRM')
})
