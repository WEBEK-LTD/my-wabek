// "Answer by itself" for customer photos: the bots keep quiet while the picture
// is read, and answer after all when no product cards were sent.
// Run: node scripts/run-ts-tests.mjs tests/insights/photo-bots.test.ts
import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'

const U = randomUUID(), C = randomUUID(), WA = randomUUID()
const tables: Record<string, Row[]> = {
  crm_photo_requests: [], crm_payment_receipts: [], messages: [], system_settings: [], user_subscriptions: [], crm_noreply_watch: [],
  commerce_products: [{ id: randomUUID(), user_id: U, name: 'Shoe', is_active: true }],
  crm_insight_settings: [], contacts: [{ id: C, user_id: U, name: 'Sara', phone: '966500000001', opted_out: false, is_blocked: false }],
  whatsapp_instances: [{ id: WA, user_id: U, instance_type: 'wa_web', status: 'connected' }],
  plans: [], users: [{ id: U, email: 'o@example.com', role: 'user', is_active: true, sub_account_of: null }],
}
let db: FakeDb, photo: typeof import('../../lib/insights/photo')
const asked: string[] = []
let limit = 10, provider: unknown = { model: 'v' }, reading: { is_product: boolean } | null = null
before(async () => {
  db = await startFakeDb(tables, { or: true })
  Object.assign(process.env, { NEXT_PUBLIC_SUPABASE_URL: db.url, SUPABASE_SERVICE_ROLE_KEY: 'k', JWT_SECRET: 'x'.repeat(40) })
  const put = async (m: Promise<object>, name: string, value: unknown) => Object.defineProperty(await m, name, { value })
  await put(import('../../lib/insights/settings'), 'loadInsightSettings', async () => ({ photo_mode: 'auto', photo_max_products: 3, photo_min_score: 40 }))
  await put(import('../../lib/insights/plan'), 'getIbPlan', async () => ({ features: { allow_photo_reco: true }, limits: { max_photo_reco_month: limit } }))
  await put(import('../../lib/crm-qw/vision'), 'visionProvider', async () => provider)
  await put(import('../../lib/crm-qw/vision'), 'askVision', async () => JSON.stringify({ ...reading, description: 'a cat', keywords: [] }))
  await put(import('../../lib/media-storage'), 'assertSafeMediaUrl', async (u: string) => u)
  await put(import('../../lib/journeys/inbound'), 'handleJourneyReply', async () => false)
  await put(import('../../lib/bot-orchestrator'), 'runInboundBots', async (p: { message: string }) => { asked.push(p.message); return 'chatbot' })
  const real = globalThis.fetch
  globalThis.fetch = (async (u: string | URL | Request, i?: RequestInit) => String(u).startsWith('https://img.example')
    ? new Response(new Uint8Array(10), { headers: { 'content-type': 'image/png' } }) : real(u, i)) as typeof fetch
  photo = await import('../../lib/insights/photo')
})
after(() => db.close())
beforeEach(() => { limit = 10; provider = { model: 'v' }; reading = { is_product: false }; asked.length = 0; tables.crm_photo_requests.length = 0; tables.messages.length = 0 })
const arrive = async (minutesAgo = 1) => {
  const id = randomUUID()
  tables.messages.push({ id, user_id: U, contact_id: C, content: 'Do you have this?', created_at: new Date(Date.now() - minutesAgo * 60_000).toISOString() })
  return photo.queuePhoto({ userId: U, instanceId: WA, contactId: C, from: '966500000001', messageRowId: id, type: 'image', mediaUrl: 'https://img.example/1.png', mimeType: 'image/png' })
}

test('a picture that will not be read does not silence the bots', async () => {
  limit = 0
  assert.equal(await arrive(), false)
  limit = 10; provider = null
  assert.equal(await arrive(), false)
  assert.deepEqual(tables.crm_photo_requests.map(r => r.status), ['quota', 'failed'])
})

test('no product in it: the bots answer, once', async () => {
  assert.equal(await arrive(), true)
  await photo.processPhotoQueue(Date.now() + 5000)
  assert.deepEqual([tables.crm_photo_requests[0].status, asked], ['not_product', ['Do you have this?']])
  await photo.processPhotoQueue(Date.now() + 5000)
  assert.equal(asked.length, 1)
})

test('not when it is old, or the customer or the team wrote since', async () => {
  await arrive(20); await photo.processPhotoQueue(Date.now() + 5000)
  await arrive(2); tables.messages.push({ id: randomUUID(), user_id: U, contact_id: C, content: 'hello?', created_at: new Date().toISOString() })
  await photo.processPhotoQueue(Date.now() + 5000)
  assert.deepEqual(asked, [])
})
