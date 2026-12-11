import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  canMove, checklistProgress, customerCanCancel, defaultChecklist, normalizeChecklist, parseSettings, priceForSize, quoteFor, toggleChecklist, validateRequest,
} from '../../lib/migration/service'

const valid = { source_crm: 'pipedrive', data_size: '1k_10k', record_types: ['contacts', 'deals', 'bogus'], contact_name: 'Lina', contact_email: 'Lina@Example.com', contact_phone: '+966 50 123 4567', preferred_date: '2026-12-20', preferred_slot: 'morning', timezone: 'Asia/Riyadh' }

test('validateRequest: cleans and checks the form', () => {
  const r = validateRequest(valid, '2026-12-11')
  assert.ok(r.ok)
  if (!r.ok) return
  assert.deepEqual(r.value.record_types, ['contacts', 'deals'])
  assert.equal(r.value.contact_email, 'lina@example.com')
  assert.equal(r.value.contact_phone, '+966501234567')
  assert.equal(r.value.timezone, 'Asia/Riyadh')
  const bad = validateRequest({ ...valid, source_crm: 'other', contact_email: 'nope', preferred_date: '2026-12-01', data_size: 'huge' }, '2026-12-11')
  assert.ok(!bad.ok)
  if (bad.ok) return
  assert.deepEqual(bad.fields.sort(), ['contact_email', 'data_size', 'preferred_date', 'source_other'])
})

test('pricing: by data size, free for annual plans, 50k+ quoted', () => {
  const s = parseSettings({ free_for_annual: true, currency: 'USD' })
  assert.deepEqual(s.prices, { lt_1k: 49, '1k_10k': 99, '10k_50k': 199 })
  assert.equal(s.price, 49)
  assert.deepEqual(quoteFor(s, true, '1k_10k'), { billing: 'free_annual', price: 0, currency: 'USD' })
  assert.deepEqual(quoteFor(s, false, '1k_10k'), { billing: 'paid', price: 99, currency: 'USD' })
  assert.deepEqual(quoteFor(s, false, '10k_50k'), { billing: 'paid', price: 199, currency: 'USD' })
  assert.deepEqual(quoteFor(s, false), { billing: 'paid', price: 49, currency: 'USD' })
  assert.deepEqual(quoteFor(s, true, '50k_plus'), { billing: 'quote', price: 0, currency: 'USD' })
  assert.equal(priceForSize(s, '50k_plus'), null)
  assert.equal(quoteFor(parseSettings({ free_for_annual: false, prices: { lt_1k: 30 } }), true, 'lt_1k').price, 30)
  assert.equal(quoteFor(parseSettings({ prices: { lt_1k: 0 } }), false, 'lt_1k').billing, 'free_admin')
  // Stored as a JSON string / garbage → safe defaults
  assert.equal(parseSettings('{"currency": "EUR"}').currency, 'EUR')
  assert.deepEqual(parseSettings({ prices: { lt_1k: -5 }, currency: 'euro' }), { enabled: true, free_for_annual: true, prices: { lt_1k: 49, '1k_10k': 99, '10k_50k': 199 }, price: 49, currency: 'USD' })
  assert.equal(parseSettings({ enabled: false }).enabled, false)
})

test('statuses and checklist', () => {
  assert.ok(canMove('requested', 'scheduled'))
  assert.ok(!canMove('requested', 'done'))
  assert.ok(canMove('review', 'done'))
  assert.ok(customerCanCancel('scheduled'))
  assert.ok(!customerCanCancel('in_progress'))
  const list = toggleChecklist(defaultChecklist(), 'dry_run', true, '2026-12-11T00:00:00Z')
  assert.deepEqual(checklistProgress(list), { done: 1, total: 8 })
  assert.equal(list.find(i => i.key === 'dry_run')!.done_at, '2026-12-11T00:00:00Z')
  const norm = normalizeChecklist([{ key: 'import', done: true, done_at: 'x' }, { key: 'nope', done: true }])
  assert.equal(norm.length, 8)
  assert.equal(norm.find(i => i.key === 'import')!.done, true)
})
