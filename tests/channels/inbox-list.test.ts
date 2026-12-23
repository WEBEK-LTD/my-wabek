// The conversation list (GET /api/inbox): the AI filters and the last message of each row.
//   node scripts/run-ts-tests.mjs tests/channels/inbox-list.test.ts
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import type { NextApiRequest, NextApiResponse } from 'next'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'

const OWNER = '11111111-1111-4111-8111-111111111111'
const NUMBER = '33333333-3333-4333-8333-333333333333'
const ann = '44444444-4444-4444-8444-444444444444', ben = '55555555-5555-4555-8555-555555555555'

let n = 0
const conversation = (id: string, contact_id: string, row: Row): Row => ({ id, owner_id: OWNER, contact_id, status: 'open', channel: 'whatsapp', channel_account_id: null, instance_id: null, last_message_at: `2026-01-0${++n}T00:00:00Z`, ...row })
const message = (contact_id: string, content: string, row: Row): Row => ({ user_id: OWNER, contact_id, content, direction: 'inbound', type: 'text', channel: 'whatsapp', channel_account_id: null, instance_id: null, created_at: `2026-01-01T00:00:0${++n % 10}Z`, ...row })
const tables: Record<string, Row[]> = {
  users: [{ id: OWNER, email: 'owner@example.com', role: 'user', is_active: true, sub_account_of: null, token_version: 0, plan_id: 'free' }],
  plans: [{ id: 'free', name: 'Free' }], team_members: [], sub_accounts: [], system_settings: [],
  // `inbox_last_from` is what the function of migration 420 answers for the row.
  conversation_assignments: [
    conversation('sms', ann, { channel: 'sms', inbox_last_from: 'customer' }), // its account was removed
    conversation('ann', ann, { instance_id: NUMBER, inbox_last_from: 'us' }),
    conversation('ben', ben, { instance_id: NUMBER, inbox_last_from: 'ai' }),
  ],
  messages: [
    message(ann, 'by SMS', { channel: 'sms' }),
    message(ann, 'on WhatsApp', { instance_id: NUMBER, direction: 'outbound' }),
    message(ben, 'from the assistant', { instance_id: NUMBER, direction: 'outbound', type: 'ai_reply' }),
  ],
  whatsapp_instances: [{ id: NUMBER, user_id: OWNER, display_name: 'Sales' }],
}
let db: FakeDb
let list: (query: Record<string, string>) => Promise<{ conversations: { id: string; last_message: { content: string } }[]; total: number; ai?: string[] }>
let migrated = true

before(async () => {
  db = await startFakeDb(tables, { rpc: { inbox_unread_counts: () => [] } })
  process.env.NEXT_PUBLIC_SUPABASE_URL = db.url
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test'
  process.env.JWT_SECRET = 'inbox-test-secret-0123456789abcdef'
  const realFetch = globalThis.fetch
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => !migrated && String(url).includes('inbox_last_from=')
    ? new Response(JSON.stringify({ code: '42703', message: 'column conversation_assignments.inbox_last_from does not exist' }), { status: 400, headers: { 'Content-Type': 'application/json' } })
    : realFetch(url, init)) as typeof fetch
  const token = await (await import('../../lib/auth')).signToken({ userId: OWNER, email: 'owner@example.com', role: 'user', tv: 0 } as never)
  const handler = (await import('../../pages/api/inbox/index')).default
  list = async query => {
    let status = 200, body: unknown
    const res = { setHeader: () => res, getHeader: () => undefined, status: (s: number) => { status = s; return res }, json: (b: unknown) => { body = b; return res }, end: () => res }
    await handler({ method: 'GET', headers: { authorization: `Bearer ${token}` }, cookies: {}, socket: {}, url: '/api/inbox', query } as unknown as NextApiRequest, res as unknown as NextApiResponse)
    assert.equal(status, 200, JSON.stringify(body))
    return body as never
  }
})
after(() => db.close())

test('every row carries the last message of its own channel, also when the channel account was removed', async () => {
  const r = await list({ instance_id: 'all' })
  assert.deepEqual(r.conversations.map(c => [c.id, c.last_message.content]), [['ben', 'from the assistant'], ['ann', 'on WhatsApp'], ['sms', 'by SMS']])
  assert.equal(r.ai, undefined)
})

test('the AI filters choose the rows in the database, and the answer names them', async () => {
  const waiting = await list({ ai: 'awaiting' })
  assert.deepEqual([waiting.conversations.map(c => c.id), waiting.total, waiting.ai], [['sms'], 1, ['awaiting']])
  assert.deepEqual((await list({ ai: 'ai' })).conversations.map(c => c.id), ['ben'])
  // Mood needs sentiment analysis, which this plan does not have: not applied, and not named.
  const mood = await list({ ai: 'unhappy' })
  assert.deepEqual([mood.conversations.length, mood.ai], [3, undefined])
})

test('before migration 420 the list comes without these filters instead of failing', async () => {
  migrated = false
  const r = await list({ ai: 'awaiting' })
  assert.deepEqual([r.conversations.length, r.ai], [3, undefined])
})
