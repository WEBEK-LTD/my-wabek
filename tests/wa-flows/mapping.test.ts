import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildBookingFlow, buildQuoteFlow } from '../../lib/wa-flows/flow-json'
import { sanitizeBookingSettings, sanitizeQuoteSettings } from '../../lib/wa-flows/types'
import { mapAnswers, parseFlowResponse, parseSlotId, quoteDealTitle, quoteSummary, slotId, toNumber } from '../../lib/wa-flows/mapping'

const defs = [
  { key: 'company', label: 'Company', type: 'text', options: [] },
  { key: 'tier', label: 'Tier', type: 'select', options: ['Gold', 'Silver'] },
]
const SVC = '5b1c9a7e-2f0d-4c1e-9a8b-3d2e1f0a9b8c'
const STAFF = '0f0e0d0c-0b0a-4909-8807-060504030201'

test('parse response_json', () => {
  const p = parseFlowResponse(JSON.stringify({ flow_token: 'wf_abcdefghijklmnopqrst', name: ' Sara ', qty: 3, tags: ['a', 'b'] }))!
  assert.equal(p.flowToken, 'wf_abcdefghijklmnopqrst')
  assert.deepEqual(p.values, { name: 'Sara', qty: '3', tags: 'a, b' })
  assert.equal(parseFlowResponse('{not json'), null)
  assert.equal(parseFlowResponse('[1]'), null)
  assert.equal(parseFlowResponse(JSON.stringify({ flow_token: 'bad token!' }))!.flowToken, null)
})

test('booking answers → appointment input + contact fields', () => {
  const { built } = buildBookingFlow({ lang: 'en', settings: sanitizeBookingSettings({ contact: { email: 'optional', custom: [{ key: 'company' }, { key: 'tier' }] } }), customDefs: defs })
  const start = '2026-12-15T09:30:00.000Z'
  const a = mapAnswers(built, {
    kind: 'booking', service: SVC, slot: slotId(start, STAFF), name: 'Sara Haddad', email: 'not-an-email', cf_0: 'Acme', cf_1: 'v1', notes: '${form.notes}',
  })
  assert.deepEqual(a.booking, { serviceId: SVC, startsAt: start, staffId: STAFF })
  assert.equal(a.name, 'Sara Haddad')
  assert.equal(a.email, null)
  assert.equal(a.notes, null, 'unfilled optional field (literal reference) is ignored')
  assert.deepEqual(a.custom, { company: 'Acme', tier: 'Silver' })
  assert.equal(mapAnswers(built, { slot: 'garbage', service: SVC }).booking, null)
})

test('quote answers → deal title + summary', () => {
  const settings = sanitizeQuoteSettings({ products: [{ id: 'o1', title: 'Website' }], currency: 'USD', contact: { email: 'optional', custom: [{ key: 'company' }] } })
  const { built } = buildQuoteFlow({ lang: 'en', settings, customDefs: defs })
  const a = mapAnswers(built, { product: 'o1', quantity: '٣', budget: '1,500', deadline: '2027-01-10', notes: 'Bilingual site', name: 'Omar', email: 'omar@example.com', cf_0: 'Acme' })
  assert.deepEqual(a.quote, { productId: 'o1', productTitle: 'Website', quantity: 3, budget: 1500, deadline: '2027-01-10' })
  assert.equal(quoteDealTitle(a, 'Quote'), 'Website — Omar')
  const s = quoteSummary(a, 'en', 'USD', { company: 'Company' })
  assert.match(s, /Budget: 1500 USD/)
  assert.match(s, /Company: Acme/)
  assert.match(s, /Details: Bilingual site/)
  assert.equal(quoteDealTitle(mapAnswers(built, {}), 'Quote'), 'Quote')
})

test('slot ids and numbers', () => {
  assert.deepEqual(parseSlotId('2026-12-15T09:30:00Z|' + STAFF), { startsAt: '2026-12-15T09:30:00.000Z', staffId: STAFF })
  assert.deepEqual(parseSlotId('2026-12-15T09:30:00Z|x'), { startsAt: '2026-12-15T09:30:00.000Z', staffId: null })
  assert.equal(parseSlotId('nope'), null)
  assert.equal(toNumber('12.5'), 12.5)
  assert.equal(toNumber('abc'), null)
})
