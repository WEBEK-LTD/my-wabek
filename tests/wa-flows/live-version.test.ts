// A live flow stays as it is until its new version is really published, and a
// customer whose time was taken can answer again.
import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'

const OWNER = '00000000-0000-4000-8000-000000000001'
const FLOW = '20000000-0000-4000-8000-000000000001'
const tables: Record<string, Row[]> = {
  whatsapp_instances: [{ id: 'n1', user_id: OWNER, status: 'connected', instance_type: 'cloud_api', waba_id: 'w', phone_number_id: '1', access_token: 't' }],
  crm_field_definitions: [], wa_flows: [], wa_flow_sends: [], contacts: [],
}
const settings = { fields: { product: 'off', quantity: 'optional', budget: 'off', deadline: 'off', notes: 'off' }, contact: { email: 'off', custom: [] }, _built: { fields: { old: 'name' } } }
const flowRow = (over: Row = {}): Row => ({
  id: FLOW, user_id: OWNER, instance_id: 'n1', kind: 'quote', name: 'Quote', language: 'en', settings, flow_json: { version: 'old' }, meta_flow_id: 'live-1', status: 'published',
  published_at: '2026-12-01T00:00:00Z', validation_errors: [], responses_count: 0, sends_count: 1, updated_at: '2026-12-01T00:00:00Z', ...over,
})
let fake: FakeDb
let server: typeof import('../../lib/wa-flows/server')
let db: ReturnType<typeof import('../../lib/supabase')['supabaseAdmin']>
let meta: Record<string, () => [number, Row]> = {}
const asked: string[] = []
const realFetch = globalThis.fetch

before(async () => {
  fake = await startFakeDb(tables, { rpc: { bot_count_run: a => { const f = tables.wa_flows.find(x => x.id === a.p_id)!; f.responses_count = Number(f.responses_count) + 1; return null } } })
  process.env.NEXT_PUBLIC_SUPABASE_URL = fake.url
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'k'
  server = await import('../../lib/wa-flows/server')
  db = (await import('../../lib/supabase')).supabaseAdmin()
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url instanceof Request ? url.url : url)
    if (!u.includes('graph.facebook.com')) return realFetch(url as string, init)
    const path = u.replace(/^.*?\/v[\d.]+\//, '')
    asked.push(path)
    const [status, body] = (meta[path] || (() => [200, { success: true }]))()
    return new Response(JSON.stringify(body), { status })
  }) as typeof fetch
})
after(() => { globalThis.fetch = realFetch; return fake.close() })
beforeEach(() => { asked.length = 0; tables.wa_flows = [flowRow()]; tables.wa_flow_sends = []; meta = { 'w/flows': () => [200, { id: 'new-2' }] } })

const publish = async () => server.publishOnMeta(db, await server.getFlow(db, OWNER, FLOW))
const bad = (): [number, Row] => [200, { validation_errors: [{ error: 'INVALID_PROPERTY', message: 'Bad label' }] }]
const refused = (): [number, Row] => [400, { error: { message: 'Token expired', code: 190 } }]

test('Meta refuses the new version: the live one is untouched and the reasons are kept', async () => {
  meta['new-2/assets'] = bad
  const f = await publish()
  assert.equal(f.status, 'published'); assert.equal(f.meta_flow_id, 'live-1')
  assert.deepEqual(f.settings._built, settings._built)
  assert.deepEqual(f.flow_json, { version: 'old' })
  assert.equal((f.validation_errors[0] as Row).message, 'Bad label')
  assert.ok(!('_pending' in server.flowOut(f).settings) && !('_built' in server.flowOut(f).settings))
  assert.ok(!asked.includes('live-1/deprecate'))

  // Fixed: the waiting version is used, the old one retired after it is live.
  delete meta['new-2/assets']; asked.length = 0
  const g = await publish()
  assert.equal(g.status, 'published'); assert.equal(g.meta_flow_id, 'new-2'); assert.deepEqual(g.validation_errors, [])
  assert.notDeepEqual(g.settings._built, settings._built)
  assert.equal(g.settings._pending, undefined)
  assert.deepEqual(asked, ['new-2/assets', 'new-2/publish', 'live-1/deprecate'])
})

test('creating or publishing fails: still live, and the next try starts afresh', async () => {
  meta['w/flows'] = refused
  let f = await publish()
  assert.deepEqual([f.status, f.meta_flow_id, (f.validation_errors[0] as Row).message], ['published', 'live-1', 'Token expired'])
  meta = { 'w/flows': () => [200, { id: 'new-2' }], 'new-2/publish': refused }
  f = await publish()
  assert.deepEqual([f.status, f.meta_flow_id, f.settings._pending], ['published', 'live-1', undefined])
})

test('a flow that is not live needs attention; one that was live once gets a new Meta flow', async () => {
  tables.wa_flows = [flowRow({ status: 'error', published_at: null, meta_flow_id: 'draft-1' })]
  meta['draft-1/assets'] = bad
  let f = await publish()
  assert.deepEqual([f.status, f.meta_flow_id], ['error', 'draft-1'])
  assert.ok(!asked.includes('w/flows'))
  tables.wa_flows = [flowRow({ status: 'error' })]
  f = await publish()
  assert.deepEqual([f.status, f.meta_flow_id], ['published', 'new-2'])
})

test('a time that was taken: the same button works again and the second answer is booked', async () => {
  const appt = await import('../../lib/appointments/server')
  const msg = await import('../../lib/appointments/messaging')
  const set = (m: object, name: string, value: unknown) => Object.defineProperty(m, name, { value, configurable: true })
  let booked: Row = { ok: false, code: 'slot_taken' }
  set(appt, 'planAccess', async () => ({ appointments: true }))
  set(appt, 'ensureSettings', async () => ({ timezone: 'UTC' }))
  set(appt, 'loadServices', async () => [{ id: 's1' }])
  set(appt, 'loadStaff', async () => [])
  set(appt, 'availableSlots', async () => [{ slots: [{ start: '2026-12-30T11:00:00Z' }] }])
  set(appt, 'bookAppointment', async () => booked)
  set(msg, 'sendCustomerText', async () => true)
  const { handleFlowReply } = await import('../../lib/wa-flows/inbound')
  const mapping = await import('../../lib/wa-flows/mapping')
  set(mapping, 'mapAnswers', () => ({ name: 'Sara', custom: {}, booking: { serviceId: 's1', staffId: null, startsAt: '2026-12-30T10:30:00Z' } }))
  const token = (await import('../../lib/wa-flows/crypto')).newFlowToken()
  tables.wa_flows = [flowRow({ kind: 'booking' })]
  tables.wa_flow_sends = [{ id: 'x', user_id: OWNER, flow_id: FLOW, flow_token: token, status: 'sent', phone: '201000000001' }]
  const answer = () => handleFlowReply({ instance: { id: 'n1', user_id: OWNER }, from: '201000000001', contactId: null, flowReply: { responseJson: JSON.stringify({ flow_token: token, a: '1' }) } })

  assert.equal(await answer(), true)
  const send = () => tables.wa_flow_sends[0]
  assert.equal(send().status, 'sent'); assert.equal((send().result as Row).error, 'slot_taken')
  booked = { ok: true, appointment: { id: 'ap1', status: 'confirmed' } }
  await answer()
  assert.equal(send().status, 'responded'); assert.equal((send().result as Row).appointment_id, 'ap1')
  booked = { ok: true, appointment: { id: 'ap2', status: 'confirmed' } }
  await answer() // sent twice: nothing new
  assert.equal((send().result as Row).appointment_id, 'ap1')
  assert.equal(tables.wa_flows[0].responses_count, 1)
})

test('the same screens are not published again, and settings alone are live at once', async () => {
  await publish()
  asked.length = 0
  const before = await server.getFlow(db, OWNER, FLOW)
  const f = await publish()
  assert.deepEqual([f.meta_flow_id, asked], [before.meta_flow_id, []])
  assert.equal(server.flowOut(f, []).pending_changes, false)
  tables.wa_flows[0].language = 'ar'
  assert.equal(server.flowOut(await server.getFlow(db, OWNER, FLOW), []).pending_changes, true)
})

test('a flow whose number is gone can be retired without Meta; a retired one counts again when it comes back', async () => {
  tables.wa_flows = [flowRow({ instance_id: null })]
  const f = await server.deprecateOnMeta(db, await server.getFlow(db, OWNER, FLOW))
  assert.deepEqual([f.status, asked], ['deprecated', []])
  tables.wa_flows = [flowRow(), flowRow({ id: '20000000-0000-4000-8000-000000000002', status: 'deprecated' })]
  await assert.rejects(server.assertFlowPlace(db, OWNER, 1), (e: { code?: string; status?: number }) => e.code === 'plan_limit' && e.status === 403)
  await server.assertFlowPlace(db, OWNER, 2)
})
