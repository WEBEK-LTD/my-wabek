import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildBookingFlow, buildQuoteFlow, validateFlowJson, DATA_API_VERSION, type FlowJson } from '../../lib/wa-flows/flow-json'
import { sanitizeBookingSettings, sanitizeQuoteSettings } from '../../lib/wa-flows/types'
import { FLOW_TEXTS } from '../../lib/wa-flows/texts'

const defs = [
  { key: 'company', label: 'Company name', type: 'text', options: [] },
  { key: 'tier', label: 'Membership tier', type: 'select', options: ['Gold', 'Silver'] },
  { key: 'birthday', label: 'Birthday', type: 'date', options: [] },
  { key: 'doc', label: 'Document', type: 'file', options: [] },
]

const footerOf = (j: FlowJson, id: string) => j.screens.find(s => s.id === id)!.layout.children.find(c => c.type === 'Footer') as any

test('booking flow: endpoint structure, terminal complete, data_api_version', () => {
  const settings = sanitizeBookingSettings({ days_ahead: 21, contact: { email: 'required', custom: [{ key: 'company', required: true }, { key: 'tier' }, { key: 'doc' }] } })
  const { json, built } = buildBookingFlow({ lang: 'en', settings, customDefs: defs })
  assert.deepEqual(validateFlowJson(json), [])
  assert.equal(json.data_api_version, DATA_API_VERSION)
  assert.match(json.version, /^\d+\.\d+$/)
  assert.ok(Number(json.version) >= 5, 'Flow JSON 5.0+ (YYYY-MM-DD date pickers)')
  assert.deepEqual(json.routing_model, { SERVICE: ['TIME'], TIME: [] })
  const [first, last] = json.screens
  assert.equal(first.terminal, undefined)
  assert.equal(last.terminal, true)
  assert.equal(footerOf(json, 'SERVICE')['on-click-action'].name, 'data_exchange')
  const done = footerOf(json, 'TIME')['on-click-action']
  assert.equal(done.name, 'complete')
  assert.equal(done.payload.slot, '${form.slot}')
  assert.equal(done.payload.service, '${data.service_id}')
  assert.equal(done.payload.email, '${form.email}')
  assert.equal(done.payload.cf_0, '${form.cf_0}')
  // file fields are never asked; select options are mapped by id
  assert.deepEqual(built.fields.map(f => f.role), ['name', 'email', 'custom', 'custom', 'notes'])
  assert.deepEqual(built.fields[3].options, { v0: 'Gold', v1: 'Silver' })
  const email = last.layout.children.find(c => c.name === 'email')!
  assert.equal(email.required, true)
  assert.equal(email['input-type'], 'email')
})

test('quote flow: navigate only, no data_api_version, data passed to the terminal screen', () => {
  const settings = sanitizeQuoteSettings({
    fields: { product: 'required', quantity: 'optional', budget: 'off', deadline: 'optional', notes: 'required' },
    products: [{ id: 'o1', title: 'Website' }, { id: 'o2', title: 'Mobile app' }], currency: 'sar',
    contact: { email: 'off', custom: [] },
  })
  assert.equal(settings.currency, 'SAR')
  const { json, built } = buildQuoteFlow({ lang: 'ar', settings, customDefs: defs })
  assert.deepEqual(validateFlowJson(json), [])
  assert.equal(json.data_api_version, undefined)
  assert.equal(json.routing_model, undefined)
  const nav = footerOf(json, 'DETAILS')['on-click-action']
  assert.equal(nav.name, 'navigate')
  assert.equal(nav.next.name, 'CONTACT')
  assert.deepEqual(Object.keys(nav.payload).sort(), ['deadline', 'notes', 'product', 'quantity'])
  const done = footerOf(json, 'CONTACT')['on-click-action']
  assert.equal(done.payload.product, '${data.product}')
  assert.equal(done.payload.name, '${form.name}')
  assert.equal(done.payload.email, undefined)
  assert.deepEqual(built.products, { o1: 'Website', o2: 'Mobile app' })
  // Arabic texts in the screens
  assert.equal(json.screens[0].title, FLOW_TEXTS.ar.q_details_title)
})

test('every language builds a valid flow with labels within limits', () => {
  for (const lang of ['en', 'ar', 'fr', 'tr'] as const) {
    const b = buildBookingFlow({ lang, settings: sanitizeBookingSettings({}), customDefs: [] })
    const q = buildQuoteFlow({ lang, settings: sanitizeQuoteSettings({ products: [{ title: 'A very long product name that exceeds the limit' }] }), customDefs: [] })
    assert.deepEqual(validateFlowJson(b.json), [], `booking ${lang}`)
    assert.deepEqual(validateFlowJson(q.json), [], `quote ${lang}`)
    const option = (q.json.screens[0].layout.children.find(c => c.name === 'product') as any)['data-source'][0]
    assert.ok(option.title.length <= 30)
  }
})

test('validator catches broken flows', () => {
  const { json } = buildBookingFlow({ lang: 'en', settings: sanitizeBookingSettings({}), customDefs: [] })
  const broken: FlowJson = JSON.parse(JSON.stringify(json))
  delete broken.data_api_version
  broken.screens[1].terminal = false
  broken.screens[0].id = 'SUCCESS'
  const errs = validateFlowJson(broken)
  assert.ok(errs.some(e => e.includes('data_api_version')))
  assert.ok(errs.some(e => e.includes('complete is only allowed')))
  assert.ok(errs.some(e => e.includes('"SUCCESS"')))
  const undeclared: FlowJson = JSON.parse(JSON.stringify(json))
  delete (undeclared.screens[1].data as any).summary
  assert.ok(validateFlowJson(undeclared).some(e => e.includes('${data.summary}')))
})

test('settings sanitising', () => {
  const b = sanitizeBookingSettings({ service_ids: ['x', '5b1c9a7e-2f0d-4c1e-9a8b-3d2e1f0a9b8c'], days_ahead: 999, contact: { email: 'bogus', custom: [{ key: 'a b' }, { key: 'ok' }, { key: 'ok' }] } })
  assert.deepEqual(b.service_ids, ['5b1c9a7e-2f0d-4c1e-9a8b-3d2e1f0a9b8c'])
  assert.equal(b.days_ahead, 60)
  assert.equal(b.contact.email, 'optional')
  assert.deepEqual(b.contact.custom, [{ key: 'ok', required: false }])
})
