// A message sent from the inbox gets its contact and its conversation (lib/inbox-live-send.ts):
//   node scripts/run-ts-tests.mjs tests/channels/inbox-live-send.test.ts
import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'

const OWNER = '11111111-1111-4111-8111-111111111111'
const AGENT = '22222222-2222-4222-8222-222222222222'
const NUMBER = '33333333-3333-4333-8333-333333333333'
const CONTACT = '44444444-4444-4444-8444-444444444444'
const FOREIGN = '55555555-5555-4555-8555-555555555555'
const PHONE = '201000000000'
const since = '2026-01-01T00:00:00.000Z'
const owner = { userId: OWNER }

const tables: Record<string, Row[]> = {}
let db: FakeDb
let admin: ReturnType<typeof import('../../lib/supabase').supabaseAdmin>
let live: typeof import('../../lib/inbox-live-send')
/** Runs once, right after the first update of a conversation. */
let meanwhile: (() => void) | null = null

before(async () => {
  db = await startFakeDb(tables, { unique: { conversation_assignments: ['owner_id', 'contact_id', 'instance_id'] } })
  process.env.NEXT_PUBLIC_SUPABASE_URL = db.url
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test'
  const realFetch = globalThis.fetch
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const r = await realFetch(url, init)
    if (meanwhile && init?.method === 'PATCH' && String(url).includes('/conversation_assignments')) { meanwhile(); meanwhile = null }
    return r
  }) as typeof fetch
  admin = (await import('../../lib/supabase')).supabaseAdmin()
  live = await import('../../lib/inbox-live-send')
})
after(() => db.close())
beforeEach(() => {
  Object.assign(tables, {
    contacts: [{ id: FOREIGN, user_id: AGENT, phone: PHONE }],
    messages: [], conversation_assignments: [], crm_branch_members: [], governance_settings: [], webhooks: [],
  })
})

const message = (contact_id: string | null, wa_message_id: string | null = 'w1'): Row =>
  ({ id: `m-${wa_message_id}`, user_id: OWNER, instance_id: NUMBER, contact_id, wa_message_id, to_phone: PHONE, created_at: '2026-01-01T00:00:01.000Z' })

test('a number nobody saved becomes a contact, and the message starts its conversation', async () => {
  tables.messages.push(message(null))
  assert.equal(await live.liveContact(admin, OWNER, PHONE), null)
  const r = await live.fileLiveSend(admin, owner, { instanceId: NUMBER, to: PHONE, contactId: null, messageId: 'w1', since })
  const contact = tables.contacts.find(c => c.user_id === OWNER)!
  assert.equal(contact.phone, PHONE)
  assert.equal(tables.messages[0].contact_id, contact.id)
  const [conv] = tables.conversation_assignments
  assert.deepEqual([conv.owner_id, conv.contact_id, conv.instance_id], [OWNER, contact.id, NUMBER])
  assert.ok(conv.last_message_at && conv.last_read_at)
  assert.deepEqual(r, { contact_id: contact.id, conversation_id: conv.id })
})

test('a message WhatsApp gave no id is found by its number and time; older ones stay as they are', async () => {
  tables.messages.push(message(null, null), { ...message(null, null), id: 'old', created_at: '2025-12-31T00:00:00.000Z' })
  const { contact_id } = await live.fileLiveSend(admin, owner, { instanceId: NUMBER, to: PHONE, contactId: null, since })
  assert.deepEqual(tables.messages.map(m => m.contact_id), [contact_id, null])
})

test('a reply moves the conversation up and leaves status, priority and assignee alone', async () => {
  tables.contacts.push({ id: CONTACT, user_id: OWNER, phone: PHONE })
  tables.messages.push(message(CONTACT))
  const state = { status: 'pending', priority: 'high', assigned_to: AGENT }
  tables.conversation_assignments.push({ id: 'conv', owner_id: OWNER, contact_id: CONTACT, instance_id: NUMBER, ...state, last_message_at: since })
  const r = await live.fileLiveSend(admin, owner, { instanceId: NUMBER, to: PHONE, contactId: CONTACT, messageId: 'w1', since })
  assert.deepEqual(r, { contact_id: CONTACT, conversation_id: 'conv' })
  const [conv, ...more] = tables.conversation_assignments
  assert.equal(more.length, 0)
  assert.deepEqual({ status: conv.status, priority: conv.priority, assigned_to: conv.assigned_to }, state)
  assert.ok(String(conv.last_message_at) > since)
})

test('the customer writes at the same moment: one conversation, not two', async () => {
  tables.contacts.push({ id: CONTACT, user_id: OWNER, phone: PHONE })
  meanwhile = () => tables.conversation_assignments.push({ id: 'theirs', owner_id: OWNER, contact_id: CONTACT, instance_id: NUMBER })
  const r = await live.fileLiveSend(admin, owner, { instanceId: NUMBER, to: PHONE, contactId: CONTACT, messageId: 'w1', since })
  assert.equal(r.conversation_id, 'theirs')
  assert.equal(tables.conversation_assignments.length, 1)
})

test('the contact is always one of this account', async () => {
  tables.contacts.push({ id: CONTACT, user_id: OWNER, phone: `+${PHONE}` })
  assert.equal(await live.liveContact(admin, OWNER, PHONE, FOREIGN), CONTACT)
  assert.equal(await live.liveContact(admin, OWNER, PHONE, 'x'), CONTACT)
  assert.equal(await live.liveContact(admin, OWNER, '209999999999', FOREIGN), null)
})
