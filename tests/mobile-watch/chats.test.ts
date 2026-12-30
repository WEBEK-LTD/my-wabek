// The chats of a watch, the reply from a notification, and the notification that has the button.
import '../governance/next-stub.mjs'
import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import http2 from 'node:http2'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'
import { compactChat, compactMessage, replyProblem } from '../../lib/watch-chats'

const OWNER = randomUUID(), LIMITED = randomUUID(), OTHER = randomUUID(), VIEWER = randomUUID()
const A = randomUUID(), B = randomUUID(), CONTACT = randomUUID(), GONE = randomUUID()
const CHAT_A = randomUUID(), CHAT_B = randomUUID(), CHAT_GONE = randomUUID()
const now = Date.now(), at = (min: number) => new Date(now - min * 60000).toISOString()
const msg = (instance_id: string, min: number, extra: Row = {}) => ({
  id: randomUUID(), user_id: OWNER, instance_id, contact_id: CONTACT, channel: 'whatsapp', direction: 'inbound', type: 'text', content: `hello ${min}`, status: 'received', meta: {}, created_at: at(min), ...extra,
})
const fresh = (): Record<string, Row[]> => ({
  plans: [{ id: 'biz', name: 'Business' }],
  users: [OWNER, LIMITED, OTHER, VIEWER].map(id => ({ id, plan_id: 'biz', sub_account_of: [LIMITED, VIEWER].includes(id) ? OWNER : null, role: 'user', is_active: true, token_version: 0, email: `${id.slice(0, 8)}@example.com` })),
  team_members: [
    { id: randomUUID(), status: 'active', owner_id: OWNER, user_id: LIMITED, role: 'agent', numbers_limited: true, permissions: { preset: 'custom', areas: { inbox: 'edit' } } },
    { id: randomUUID(), status: 'active', owner_id: OWNER, user_id: VIEWER, role: 'agent', numbers_limited: false, permissions: { preset: 'custom', areas: { inbox: 'view' } } },
  ],
  team_member_instances: [{ id: randomUUID(), member_user_id: LIMITED, instance_id: A }],
  whatsapp_instances: [A, B].map(id => ({ id, user_id: OWNER, status: 'connected', instance_type: 'wa_web', display_name: 'n' })),
  contacts: [{ id: CONTACT, user_id: OWNER, phone: '201000000001', name: 'Mona', created_at: at(500) }, { id: GONE, user_id: OWNER, phone: '201000000002', name: 'Gone', created_at: at(500) }],
  messages: [msg(A, 3), msg(A, 2, { direction: 'outbound', status: 'failed' }), msg(A, 1, { type: 'image', content: null }), msg(B, 9, { content: 'secret of B' })],
  conversation_assignments: [
    { id: CHAT_A, instance_id: A, contact_id: CONTACT, last_message_at: at(1) }, { id: CHAT_B, instance_id: B, contact_id: CONTACT, last_message_at: at(9) },
    { id: CHAT_GONE, instance_id: null, contact_id: GONE, last_message_at: at(20) },
  ].map(c => ({ owner_id: OWNER, status: 'open', channel: 'whatsapp', channel_account_id: null, former_instance_id: null, ...c })),
  mobile_push_tokens: [], auth_sessions: [], notifications: [], push_subscriptions: [], system_settings: [], audit_logs: [], activity_logs: [],
  governance_member_scopes: [], governance_settings: [], governance_teams: [], governance_team_members: [], crm_branch_members: [],
})
const tables = fresh()
let db: FakeDb
let route: (req: never, res: never) => unknown
const tokens: Record<string, string> = {}

async function call(method: string, who: string, { query = {}, body }: { query?: Row; body?: Row } = {}) {
  const out = { status: 0, body: {} as Row }
  const res = { status(s: number) { out.status = s; return this }, json(b: Row) { out.body = b; return this }, setHeader() {}, getHeader() {}, end() {} }
  await route({ method, headers: { authorization: `Bearer ${tokens[who]}` }, cookies: {}, socket: {}, url: '/api/mobile/chats', query, body } as never, res as never)
  return out as { status: number; body: any } // eslint-disable-line @typescript-eslint/no-explicit-any
}

before(async () => {
  db = await startFakeDb(tables, { or: true })
  process.env.NEXT_PUBLIC_SUPABASE_URL = db.url
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test'
  process.env.JWT_SECRET = 'watch-test-secret-0123456789abcdef'
  const { signToken } = await import('../../lib/auth')
  for (const u of tables.users) tokens[u.id as string] = await signToken({ userId: u.id, email: u.email, role: 'user', tv: 0 } as never)
  route = (await import('../../pages/api/mobile/chats')).default as never
})
beforeEach(() => { for (const [k, v] of Object.entries(fresh())) if (!['users', 'team_members'].includes(k)) tables[k].splice(0, tables[k].length, ...v) })
after(() => db.close())

test('one chat: small messages, oldest first, only of its own number', async () => {
  const r = await call('GET', OWNER, { query: { id: CHAT_A } })
  assert.equal(r.status, 200)
  assert.deepEqual(r.body.messages.map((m: Row) => [m.text, m.kind, m.mine, m.failed]), [['hello 3', null, false, false], ['hello 2', null, true, true], ['', 'image', false, false]])
  const tapped = await call('GET', OWNER, { query: { contact_id: CONTACT, instance_id: B } })
  assert.deepEqual([tapped.body.id, tapped.body.messages[0].text], [CHAT_B, 'secret of B'], 'a tapped notification knows the contact and the number')
  assert.ok(tables.conversation_assignments.find(c => c.id === CHAT_A)!.last_read_at, 'opening it on the watch marks it read')
})

test('nobody else sees or answers it', async () => {
  assert.equal((await call('GET', OTHER, { query: { id: CHAT_A } })).status, 404)
  assert.equal((await call('GET', LIMITED, { query: { id: CHAT_B } })).status, 403, 'a member of number A only')
  assert.equal((await call('POST', LIMITED, { body: { id: CHAT_B, text: 'hi' } })).status, 403)
  assert.equal((await call('POST', VIEWER, { body: { id: CHAT_A, text: 'hi' } })).status, 403, 'may look, not write')
  assert.equal((await call('POST', OTHER, { body: { contact_id: CONTACT, instance_id: A, text: 'hi' } })).status, 404)
})

test('a reply needs a text, a chat and a number', async () => {
  assert.equal((await call('POST', OWNER, { body: { id: CHAT_A, text: '   ' } })).body.code, 'empty')
  assert.equal((await call('POST', OWNER, { body: { text: 'hi' } })).body.code, 'not_found')
  assert.deepEqual([(await call('POST', OWNER, { body: { id: CHAT_GONE, text: 'hi' } })).status, (await call('POST', OWNER, { body: { contact_id: GONE, text: 'hi' } })).body.code], [409, 'number_removed'])
})

test('words for the watch', () => {
  assert.deepEqual(compactChat({ id: 1, contacts: { phone: '201' }, last_message_at: 'x', last_message: { type: 'audio', content: '', direction: 'inbound' } }), { id: '1', name: '+201', preview: '', kind: 'audio', at: 'x', unread: 0, mine: false })
  assert.equal(compactMessage({ id: 1, content: 'a\nb', type: 'text' }).text, 'a\nb')
  assert.equal(replyProblem({ outside_window: true, error: 'outside_window' }), 'outside_window')
  assert.equal(replyProblem({ error: 'plan_limit', code: 'plan_limit' }), 'limit')
  assert.equal(replyProblem({ error: 'opted_out', code: 'opted_out' }), 'opted_out')
  assert.equal(replyProblem({ code: 'account_disabled' }), 'number_offline')
  assert.equal(replyProblem({ error: 'boom' }), 'failed')
})

test('the reply button only goes to builds that have it', async () => {
  const { generateKeyPairSync } = await import('node:crypto')
  const pem = (t: 'rsa' | 'ec') => (t === 'rsa' ? generateKeyPairSync('rsa', { modulusLength: 2048 }) : generateKeyPairSync('ec', { namedCurve: 'P-256' })).privateKey.export({ type: 'pkcs8', format: 'pem' }) as string
  Object.assign(process.env, { APNS_KEY_ID: 'k', APNS_TEAM_ID: 't', APNS_KEY: pem('ec'), FCM_SERVICE_ACCOUNT: JSON.stringify({ client_email: 'a@b', private_key: pem('rsa'), project_id: 'p' }) })
  const apple: any[] = [], google: any[] = [] // eslint-disable-line @typescript-eslint/no-explicit-any
  const connect = http2.connect
  // Apple: every request is answered with 200 after its body came in.
  ;(http2 as { connect: unknown }).connect = () => ({
    on() {}, close() {},
    request: () => {
      const on: Record<string, (x?: unknown) => void> = {}
      return { on(e: string, f: (x?: unknown) => void) { on[e] = f }, close() {}, end(b: string) { apple.push(JSON.parse(b)); setImmediate(() => { on.response?.({ ':status': 200 }); on.end?.() }) } }
    },
  })
  const real = globalThis.fetch
  globalThis.fetch = (async (u: string | URL | Request, o?: RequestInit) => {
    const url = String(u instanceof Request ? u.url : u)
    if (url.includes('oauth2')) return Response.json({ access_token: 'x', expires_in: 3600 })
    if (url.includes('fcm.')) { google.push(JSON.parse(String(o?.body)).message); return Response.json({}) }
    return real(u, o)
  }) as typeof fetch
  try {
    const row = (token: string, provider: string, prefs: Row) => ({ token, provider, prefs, user_id: OWNER, actual_user_id: null, locale: 'en', session_id: null })
    tables.mobile_push_tokens.push(row('a'.repeat(64), 'apns', { reply: true }), row('b'.repeat(64), 'apns', {}), row('n'.repeat(120), 'fcm', { reply: true }), row('o'.repeat(120), 'fcm', {}))
    const { sendMobilePush } = await import('../../lib/mobile-push')
    assert.deepEqual(await sendMobilePush(OWNER, 'message', { from: 'Mona', preview: 'Hi' }, { contact_id: CONTACT, instance_id: A }), { devices: 4, sent: 4 })
    assert.deepEqual(apple.map(p => p.aps.category).sort(), ['message', undefined])
    assert.ok(apple.every(p => p.aps['thread-id'] === `chat.${CONTACT}` && p.aps.alert.title === 'Mona'))
    const [neu, old] = [google.find(m => m.token.startsWith('n'))!, google.find(m => m.token.startsWith('o'))!]
    assert.equal(neu.notification, undefined, 'the app draws it itself')
    assert.deepEqual([neu.data.title, neu.data.message, neu.data.categoryId, neu.data.channelId, JSON.parse(neu.data.body).contact_id], ['Mona', 'Hi', 'message', 'messages', CONTACT])
    assert.deepEqual(old.notification, { title: 'Mona', body: 'Hi' })
    apple.length = google.length = 0
    await sendMobilePush(OWNER, 'number_disconnected', { phone: '1' })
    assert.ok(google.every(m => m.notification) && apple.every(p => !p.aps.category), 'nothing to answer there')
  } finally {
    ;(http2 as { connect: unknown }).connect = connect
    globalThis.fetch = real
  }
})
