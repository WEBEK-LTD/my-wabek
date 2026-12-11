import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createFlow, flowMessagePayload, publishFlow, uploadFlowJson, getFlowStatus, GraphError } from '../../lib/wa-flows/graph'

// The Graph API is mocked: nothing here reaches Meta.
type Call = { url: string; method: string; body: unknown }
function mockFetch(responses: Array<{ status?: number; json: unknown }>) {
  const calls: Call[] = []
  const orig = globalThis.fetch
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url: String(url), method: String(init?.method || 'GET'), body: init?.body })
    const r = responses.shift() || { json: {} }
    return new Response(JSON.stringify(r.json), { status: r.status || 200 })
  }) as typeof fetch
  return { calls, restore: () => { globalThis.fetch = orig } }
}

test('flow message payload', () => {
  const p = flowMessagePayload({ to: '966500000000', flowId: '123', flowToken: 'wf_abcdefghijklmnop', header: 'Book', body: 'Pick a time', cta: 'Book now', action: 'navigate', screen: 'SERVICE', data: { min_date: '2026-12-11' } })
  assert.equal(p.type, 'interactive')
  assert.equal(p.interactive.type, 'flow')
  assert.deepEqual(p.interactive.action.parameters, {
    flow_message_version: '3', flow_token: 'wf_abcdefghijklmnop', flow_id: '123', flow_cta: 'Book now', flow_action: 'navigate',
    flow_action_payload: { screen: 'SERVICE', data: { min_date: '2026-12-11' } },
  })
  const q = flowMessagePayload({ to: '1', flowId: '1', flowToken: 'wf_abcdefghijklmnop', body: 'x', cta: 'y', action: 'navigate', screen: 'DETAILS' })
  assert.deepEqual(q.interactive.action.parameters.flow_action_payload, { screen: 'DETAILS' })
  assert.equal(q.interactive.header, undefined)
})

test('create → upload → publish → status (mocked Graph)', async () => {
  const m = mockFetch([
    { json: { id: '987654321' } },
    { json: { success: true, validation_errors: [] } },
    { json: { success: true } },
    { json: { id: '987654321', status: 'PUBLISHED', validation_errors: [] } },
  ])
  try {
    const id = await createFlow('111', 'tok', { name: 'Booking', category: 'APPOINTMENT_BOOKING', endpointUri: 'https://example.com/api/wa-flows/endpoint/x' })
    assert.equal(id, '987654321')
    assert.match(m.calls[0].url, /\/v\d+\.\d+\/111\/flows$/)
    assert.deepEqual(JSON.parse(String(m.calls[0].body)), { name: 'Booking', categories: ['APPOINTMENT_BOOKING'], endpoint_uri: 'https://example.com/api/wa-flows/endpoint/x' })
    assert.deepEqual(await uploadFlowJson(id, 'tok', { version: '7.1', screens: [] }), [])
    assert.ok(m.calls[1].url.endsWith('/987654321/assets'))
    const form = m.calls[1].body as FormData
    assert.equal(form.get('asset_type'), 'FLOW_JSON')
    assert.equal(form.get('name'), 'flow.json')
    await publishFlow(id, 'tok')
    assert.ok(m.calls[2].url.endsWith('/987654321/publish'))
    assert.equal((await getFlowStatus(id, 'tok')).status, 'PUBLISHED')
    assert.match(m.calls[3].url, /fields=id,name,status,validation_errors/)
  } finally { m.restore() }
})

test('Graph errors surface as GraphError', async () => {
  const m = mockFetch([{ status: 400, json: { error: { message: 'Invalid parameter', code: 100 } } }])
  try {
    await assert.rejects(() => publishFlow('1', 'tok'), (e: unknown) => e instanceof GraphError && e.code === 100 && e.message === 'Invalid parameter')
  } finally { m.restore() }
})
