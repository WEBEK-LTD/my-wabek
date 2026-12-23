// The inbox conversation behind a stored message: node scripts/run-ts-tests.mjs tests/channels/conversation.test.ts
import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'

const OLD = '2026-01-01T00:00:00.000Z'
const number = { owner_id: 'owner', contact_id: 'contact', instance_id: 'number' }
const telegram = { owner_id: 'owner', contact_id: 'contact', instance_id: null, channel: 'telegram', channel_account_id: 'bot' }
const tables: Record<string, Row[]> = { conversation_assignments: [] }
let db: FakeDb
let touch: (key: typeof number | typeof telegram, reopen?: boolean) => Promise<string | null>

before(async () => {
  db = await startFakeDb(tables, { unique: { conversation_assignments: ['owner_id', 'contact_id', 'instance_id', 'channel_account_id'] } })
  process.env.NEXT_PUBLIC_SUPABASE_URL = db.url
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test'
  const { supabaseAdmin } = await import('../../lib/supabase')
  const { touchConversation } = await import('../../lib/inbox-access')
  touch = (key, reopen = true) => touchConversation(supabaseAdmin(), key, { reopen })
})
after(() => db.close())
beforeEach(() => { tables.conversation_assignments.length = 0 })

const existing = (over: Row): Row => {
  const row: Row = { id: 'conv', ...number, status: 'open', priority: 'normal', assigned_to: 'agent', tags: ['vip'], notes: 'note', last_message_at: OLD, last_activity: OLD, updated_at: OLD, ...over }
  tables.conversation_assignments.push(row)
  return row
}

test('a customer who writes again keeps the priority, assignee, tags and notes', async () => {
  const row = existing({ priority: 'urgent' })
  assert.equal(await touch(number), 'conv')
  assert.deepEqual([row.status, row.priority, row.assigned_to, row.tags, row.notes], ['open', 'urgent', 'agent', ['vip'], 'note'])
  for (const k of ['last_message_at', 'last_activity', 'updated_at']) assert.ok(String(row[k]) > OLD, k)
})

test('a message reopens a pending or resolved conversation, never one in Spam', async () => {
  for (const [before, after] of [['pending', 'open'], ['resolved', 'open'], ['spam', 'spam']]) {
    tables.conversation_assignments.length = 0
    const row = existing({ status: before })
    await touch(number)
    assert.equal(row.status, after)
    assert.ok(String(row.last_message_at) > OLD)
  }
})

test('our own message on a channel does not reopen the conversation', async () => {
  const row = existing({ ...telegram, status: 'resolved' })
  assert.equal(await touch(telegram, false), 'conv')
  assert.equal(row.status, 'resolved')
})

test('the first message creates one open conversation per number and per channel account', async () => {
  const [a, b, c] = await Promise.all([touch(number), touch(number), touch(telegram)])
  assert.equal(a, b)
  assert.notEqual(a, c)
  assert.deepEqual(tables.conversation_assignments.map(r => [r.instance_id, r.channel_account_id, r.status, r.priority]).sort(), [[null, 'bot', 'open', 'normal'], ['number', undefined, 'open', 'normal']])
})
