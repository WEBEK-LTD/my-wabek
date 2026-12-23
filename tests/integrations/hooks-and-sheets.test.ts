// "New contact" for imports goes through the delivery queue, one after another;
// a Google Sheets tab is enlarged first and never left empty.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'

const USER = '11111111-1111-4111-8111-111111111111'
const tables: Record<string, Row[]> = {
  zapier_hooks: [{ id: 'h1', user_id: USER, target_url: 'https://hooks.example.com/x', event: 'contact_created', is_active: true, secret: 's', failure_count: 0, trigger_count: 0 }],
  webhook_deliveries: [], google_sheets_connections: [], sheets_sync_jobs: [], contacts: [],
}
let db: FakeDb
before(async () => {
  db = await startFakeDb(tables)
  process.env.NEXT_PUBLIC_SUPABASE_URL = db.url
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'k'
  process.env.JWT_SECRET = 'test-secret-test-secret-test-secret'
})
after(() => db.close())

test('imported contacts wait in the queue, spaced out, a second import behind the first', async () => {
  const { newContacts, newContact } = await import('@/lib/outgoing-webhooks')
  await newContacts(USER, [{ id: 'c1', phone: '201', name: 'A' }, { id: 'c2', phone: 'x-ig-9', tags: ['t'] }], 'import')
  await newContact(USER, { id: 'c3', phone: '203' }, 'Odoo', { bulk: true })
  const rows = tables.webhook_deliveries
  assert.deepEqual(rows.map(r => (r.payload as { data: Row }).data), [
    { contact_id: 'c1', phone: '201', name: 'A', email: null, tags: [], source: 'import' },
    { contact_id: 'c2', phone: null, name: null, email: null, tags: ['t'], source: 'import' },
    { contact_id: 'c3', phone: '203', name: null, email: null, tags: [], source: 'Odoo' },
  ])
  const at = rows.map(r => Date.parse(String(r.next_attempt_at)))
  assert.deepEqual([at[1] - at[0], at[2] - at[1]], [1500, 1500])
  assert.ok(rows.every(r => r.attempts === 0 && r.status === 'pending'))
})

test('Google Sheets: enlarge, write, then clear only what is left over', async () => {
  const { writeTab } = await import('@/lib/automation-hooks/sheets')
  const calls: Array<{ what: string; body: Row }> = []
  const real = globalThis.fetch
  let tab = { sheetId: 5, title: 'Contacts', gridProperties: { rowCount: 1000, columnCount: 26 } }
  let failWrite = false
  globalThis.fetch = (async (url: string, init: { method: string; body?: string }) => {
    const body = JSON.parse(init.body || '{}')
    if (init.method === 'GET') return new Response(JSON.stringify({ sheets: [{ properties: tab }] }), { status: 200 })
    calls.push({ what: init.method === 'PUT' ? 'write' : url.endsWith('batchClear') ? 'clear' : 'grid', body })
    return new Response('{}', { status: init.method === 'PUT' && failWrite ? 400 : 200 })
  }) as never
  try {
    const rows = (n: number) => Array.from({ length: n }, () => ['a', 'b'])
    await writeTab('t', 's', 'Contacts', rows(1501))
    assert.deepEqual(calls.map(c => c.what), ['grid', 'write', 'clear'])
    assert.deepEqual((calls[0].body.requests as { updateSheetProperties: { properties: { gridProperties: unknown } } }[])[0].updateSheetProperties.properties.gridProperties, { rowCount: 1501, columnCount: 26 })
    calls.length = 0
    tab = { ...tab, gridProperties: { rowCount: 1501, columnCount: 2 } }
    await writeTab('t', 's', 'Contacts', rows(10))
    assert.deepEqual(calls.map(c => c.what), ['write', 'clear'])
    assert.deepEqual(calls[1].body, { ranges: ["'Contacts'!A11:B1501"] })
    calls.length = 0
    failWrite = true
    await assert.rejects(writeTab('t', 's', 'Contacts', rows(10)))
    assert.deepEqual(calls.map(c => c.what), ['write'], 'nothing is cleared when the write failed')
  } finally { globalThis.fetch = real }
})

test('a paused webhook keeps its waiting events for three days, a deleted one ends them', async () => {
  const { retryWebhookDeliveries } = await import('@/lib/outgoing-webhooks')
  const past = new Date(Date.now() - 60_000).toISOString()
  const row = (id: string, hook_id: string, created_at = past): Row => ({ id, hook_id, user_id: USER, event: 'contact_created', payload: {}, attempts: 1, status: 'pending', created_at, next_attempt_at: past })
  tables.zapier_hooks = [{ id: 'h2', user_id: USER, target_url: 'https://hooks.example.com/x', event: 'contact_created', is_active: false, secret: 's' }]
  tables.webhook_deliveries = [row('w1', 'h2'), row('w2', 'h2'), row('w3', 'h2', new Date(Date.now() - 4 * 86_400_000).toISOString()), row('w4', 'gone')]
  await retryWebhookDeliveries()
  const by = (id: string) => tables.webhook_deliveries.find(r => r.id === id) as Row
  assert.deepEqual(['w1', 'w2', 'w3', 'w4'].map(id => by(id).status), ['pending', 'pending', 'failed', 'failed'])
  for (const id of ['w1', 'w2']) assert.ok(Date.parse(String(by(id).next_attempt_at)) > Date.now() + 50 * 60_000, id)
  assert.equal(by('w4').last_error, 'Webhook removed')
})
