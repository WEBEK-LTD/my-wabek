import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizePhone, parseMaintenanceInput, parsePageInput, parseWarrantyInput, reminderText } from '@/lib/crm-support/warranties'

const C = '0b7c2a8e-9f1d-4c3e-8a6b-123456789abc'
const today = '2026-12-10'

test('warranty: months after the purchase date', () => {
  const r = parseWarrantyInput({ contact_id: C, product_name: ' AC unit ', purchase_date: '2026-01-15', months: 24 }, { partial: false, today })
  assert.equal(r.ok, true)
  if (r.ok) {
    assert.equal(r.value.product_name, 'AC unit')
    assert.equal(r.value.starts_on, '2026-01-15')
    assert.equal(r.value.expires_on, '2028-01-14')
  }
})

test('warranty: starts today without a purchase date; validation errors', () => {
  const r = parseWarrantyInput({ contact_id: C, product_name: 'TV', months: 12 }, { partial: false, today })
  assert.equal(r.ok && r.value.starts_on, today)
  assert.deepEqual(parseWarrantyInput({ contact_id: C, product_name: 'TV' }, { partial: false, today }), { ok: false, error: 'expires_on or months required', field: 'expires_on' })
  assert.equal(parseWarrantyInput({ contact_id: 'x', product_name: 'TV', months: 1 }, { partial: false, today }).ok, false)
  assert.equal(parseWarrantyInput({ contact_id: C, product_name: 'TV', starts_on: '2026-05-01', expires_on: '2026-04-01' }, { partial: false, today }).ok, false)
  assert.equal(parseWarrantyInput({ contact_id: C, product_name: 'TV', months: 1, remind_days_before: 400 }, { partial: false, today }).ok, false)
})

test('warranty partial update re-arms the reminder when the expiry changes', () => {
  const r = parseWarrantyInput({ expires_on: '2028-01-01' }, { partial: true, today })
  assert.deepEqual(r, { ok: true, value: { expires_on: '2028-01-01', reminder_sent_at: null } })
  const n = parseWarrantyInput({ notes: 'x' }, { partial: true, today })
  assert.deepEqual(n, { ok: true, value: { notes: 'x' } })
})

test('maintenance and registration page input', () => {
  assert.equal(parseMaintenanceInput({ contact_id: C, title: 'Filter change', interval_months: 6, next_due_on: '2027-01-01' }, { partial: false }).ok, true)
  assert.equal(parseMaintenanceInput({ contact_id: C, title: 'x', interval_months: 0, next_due_on: '2027-01-01' }, { partial: false }).ok, false)
  assert.equal(parsePageInput({ slug: 'Air-Pro-2026', title: 'Register', product_name: 'Air Pro' }, { partial: false }).ok, true)
  assert.equal(parsePageInput({ slug: 'a', title: 'Register', product_name: 'Air Pro' }, { partial: false }).ok, false)
  assert.equal(parsePageInput({ slug: 'bad slug', title: 'Register', product_name: 'Air Pro' }, { partial: false }).ok, false)
})

test('phone normalisation', () => {
  assert.equal(normalizePhone('+966 50 123 4567'), '966501234567')
  assert.equal(normalizePhone('00905321234567'), '905321234567')
  assert.equal(normalizePhone('٠٠٩٦٦٥٠١٢٣٤٥٦٧'), '966501234567')
  assert.equal(normalizePhone('0501234567'), null)
  assert.equal(normalizePhone('123'), null)
})

test('reminder texts: built-in per language, custom text with placeholders', () => {
  const en = reminderText('warranty', null, 'en', { name: 'Sara', product: 'AC unit', date: '2027-01-05' })
  assert.match(en, /Sara/)
  assert.match(en, /AC unit/)
  assert.match(en, /5 January 2027/)
  assert.match(reminderText('maintenance', null, 'ar', { name: null, product: 'المكيف', date: '2027-01-05' }), /المكيف/)
  assert.equal(reminderText('warranty', 'Hi {{name}}: {{product}} until {{date}}', 'en', { name: 'Ali', product: 'TV', date: '2027-01-05' }), 'Hi Ali: TV until 5 January 2027')
})
