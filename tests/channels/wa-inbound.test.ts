// Incoming messages from the request to the database: the WhatsApp QR events
// (pages/api/whatsapp/wa-web-events.ts), the Cloud API webhook
// (pages/api/whatsapp/webhook.ts) and the channel webhooks (Messenger, SMS),
// with a stand-in for the database. Outgoing messages and the bots are
// recorded instead of run.
import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { Readable } from 'node:stream'
import axios from 'axios'
import { attachmentsOf } from '../../lib/channels/email-attachments'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'

const QR = '11111111-1111-4111-8111-111111111111'
const CLOUD = '22222222-2222-4222-8222-222222222222'
const PHONE = '201000000001'
const LID = '123456789@lid'
const ago = (seconds: number) => Math.floor(Date.now() / 1000) - seconds
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10)

let db: FakeDb
let qr: (req: any, res: any) => unknown
let cloud: (req: any, res: any) => unknown
let bots: { from: string; message: string }[] = []
let sent: { to: string; text: string }[] = []
const merged: Row[] = []
const tables: Record<string, Row[]> = {}
const fresh = (): Record<string, Row[]> => ({
  users: [{ id: 'u1', plan_id: 'pro', is_active: true }],
  plans: [{ id: 'pro', name: 'Pro', allow_commerce: true, allow_wa_groups: false }],
  whatsapp_instances: [
    { id: QR, user_id: 'u1', type: 'wa_web', instance_type: 'wa_web', status: 'connected', phone_number: '966500000001' },
    { id: CLOUD, user_id: 'u1', type: 'cloud_api', instance_type: 'cloud_api', status: 'connected', phone_number_id: 'pn1', access_token: 't' },
  ],
  contacts: [], messages: [], conversation_assignments: [], crm_orders: [], commerce_settings: [], commerce_subscriptions: [], notifications: [], system_settings: [],
})

const reply = () => ({ statusCode: 200, status(c: number) { this.statusCode = c; return this }, json() { return this }, send() { return this } })

async function event(data: Row, name = 'message_received') {
  const res = reply()
  await qr({ method: 'POST', headers: { 'x-secret': 's' }, body: { event: name, instanceId: QR, data: { from: PHONE, pushName: 'Sara', type: 'text', timestamp: ago(0), ...data } } }, res)
  return res.statusCode
}
async function meta(...messages: Row[]) {
  const res = reply()
  const value = { metadata: { phone_number_id: 'pn1' }, contacts: [{ profile: { name: 'Sara' } }], messages: messages.map(m => ({ from: PHONE, timestamp: String(ago(0)), ...m })) }
  const req = Object.assign(Readable.from([Buffer.from(JSON.stringify({ entry: [{ id: 'w1', changes: [{ field: 'messages', value }] }] }))]), { method: 'POST', headers: {} })
  await cloud(req, res)
  return res.statusCode
}
const contents = () => tables.messages.filter(m => m.direction === 'inbound').map(m => m.content)
const contact = (phone: string) => tables.contacts.find(c => c.phone === phone)

before(async () => {
  Object.assign(tables, fresh())
  db = await startFakeDb(tables, {
    rpc: { crm_merge_contacts: args => { merged.push(args); return { ok: true } } },
    unique: { messages: ['wa_message_id'] },
  })
  Object.assign(process.env, { NEXT_PUBLIC_SUPABASE_URL: db.url, SUPABASE_SERVICE_ROLE_KEY: 'service-role-test', WA_WEB_SERVER_SECRET: 's' })
  const send = await import('../../lib/wa-smart-send') as Record<string, unknown>
  const record = async (p: { to: string; text: string }) => { sent.push({ to: p.to, text: p.text }); return { success: true, messageId: `out${sent.length}` } }
  send.smartSendWAWeb = record
  send.smartSend = record
  ;(await import('../../lib/bot-orchestrator') as Record<string, unknown>).runInboundBots = async (p: { from: string; message: string }) => { bots.push({ from: p.from, message: p.message }); return null }
  qr = (await import('../../pages/api/whatsapp/wa-web-events')).default
  cloud = (await import('../../pages/api/whatsapp/webhook')).default
})
beforeEach(() => {
  for (const k of Object.keys(tables)) delete tables[k]
  Object.assign(tables, fresh())
  bots = []; sent = []; merged.length = 0
})
after(async () => { await db.close() })

test('QR: an empty text (reaction, deleted message, missed call) is neither saved nor answered', async () => {
  assert.equal(await event({ messageId: 'r1', text: '' }), 200)
  assert.deepEqual([tables.messages.length, tables.contacts.length, bots.length], [0, 0, 0])
  // A photo without a caption is a message, and the bots are told what it is.
  await event({ messageId: 'p1', type: 'image', text: '' })
  assert.deepEqual(contents(), ['[image]'])
  assert.deepEqual(bots, [{ from: PHONE, message: '[image]' }])
})

test('QR: an answer typed on the phone is shown; private chats and the greeting of the phone app are not an answer', async () => {
  const phone = (data: Row) => event({ pushName: undefined, ...data }, 'message_from_phone')
  assert.equal(await phone({ messageId: 'f0', text: 'dinner at 8?' }), 200)
  assert.deepEqual([tables.messages.length, tables.contacts.length], [0, 0]) // not a customer
  await event({ messageId: 'c1', text: 'hello' })
  await phone({ messageId: 'f1', text: 'Welcome to our shop!' })
  await phone({ messageId: 'f2', text: 'It is ready', timestamp: ago(-20) })
  await phone({ messageId: 'f2', text: 'It is ready', timestamp: ago(-20) })
  await phone({ messageId: 'f3', text: 'note to self', from: '966500000001' })
  const out = tables.messages.filter(m => m.direction === 'outbound')
  assert.deepEqual(out.map(m => [m.content, m.meta]), [['Welcome to our shop!', { source: 'channel_echo', automated: true }], ['It is ready', { source: 'channel_echo' }]])
  assert.equal(bots.length, 1)
})

test('QR: a group message never becomes a contact or a reply, also on a plan without groups', async () => {
  assert.equal(await event({ messageId: 'g1', from: '120363000000000000@g.us', text: 'hello all', isGroup: true }), 200)
  assert.deepEqual([tables.messages.length, tables.contacts.length, tables.conversation_assignments.length, bots.length], [0, 0, 0, 0])
})

test('QR: a hidden id becomes the phone number as soon as WhatsApp shares it', async () => {
  // No number: the id itself is the address, and the reply goes there.
  await event({ messageId: 'h1', from: LID, lid: LID, text: 'hi' })
  assert.deepEqual(bots, [{ from: LID, message: 'hi' }])
  const id = contact(LID)!.id
  await event({ messageId: 'h2', from: PHONE, lid: LID, text: 'me again' })
  await event({ messageId: 'h3', from: PHONE, text: 'and again' })
  assert.deepEqual(tables.contacts.map(c => [c.id, c.phone]), [[id, PHONE]])
  assert.deepEqual(tables.messages.map(m => m.contact_id), [id, id, id])

  // Saved twice before: the hidden contact is merged into the one with the number, and stays blocked.
  tables.contacts.push({ id: 'old', user_id: 'u1', phone: '99@lid', name: 'Omar', is_blocked: true })
  tables.contacts.push({ id: 'known', user_id: 'u1', phone: '201000000002', name: null, is_blocked: false })
  await event({ messageId: 'h4', from: '201000000002', lid: '99@lid', text: 'hello' })
  assert.deepEqual(merged.map(m => [m.p_primary, m.p_other]), [['known', 'old']])
  assert.equal(contents().includes('hello'), false)
})

const USER = 'TR.1234567890123456'
/** A webhook as Meta sends it for somebody with a WhatsApp username: `phone` null = the number is left out. */
async function username(phone: string | null, m: Row, profile: Row = { name: 'Sara', username: 'sara.k' }) {
  const who = { user_id: USER, profile, ...(phone ? { wa_id: phone } : {}) }
  const value = { metadata: { phone_number_id: 'pn1' }, contacts: [who], messages: [{ from_user_id: USER, timestamp: String(ago(0)), type: 'text', ...(phone ? { from: phone } : {}), ...m }] }
  const res = reply()
  await cloud(Object.assign(Readable.from([Buffer.from(JSON.stringify({ entry: [{ id: 'w1', changes: [{ field: 'messages', value }] }] }))]), { method: 'POST', headers: {} }), res)
  return res.statusCode
}

test('Cloud API: a customer whose number WhatsApp hides gets a contact, a conversation and an answer', async () => {
  assert.equal(await username(null, { id: 'n1', text: { body: 'hi' } }, { username: 'sara.k' }), 200)
  const c = contact(`${USER}@lid`)!
  assert.deepEqual([c.name, c.wa_user_id], ['@sara.k', USER])
  assert.deepEqual(tables.messages.map(m => m.contact_id), [c.id])
  assert.deepEqual(tables.conversation_assignments.map(a => a.contact_id), [c.id])
  assert.deepEqual(bots, [{ from: `${USER}@lid`, message: 'hi' }])

  // The number arrives later: the same contact gets it.
  await username(PHONE, { id: 'n2', text: { body: 'me again' } })
  assert.deepEqual(tables.contacts.map(x => [x.id, x.phone]), [[c.id, PHONE]])
  // And when it is left out again, the message still belongs to them, and is answered on the number.
  await username(null, { id: 'n3', text: { body: 'third' } })
  await username(null, { id: 'n4', type: 'edit', edit: { original_message_id: 'n3', message: { type: 'text', text: { body: 'third, edited' } } } })
  assert.deepEqual([tables.contacts.length, contents(), bots.map(b => b.from)], [1, ['hi', 'me again', 'third, edited'], [`${USER}@lid`, PHONE, PHONE]])
})

test('Cloud API: a known customer who takes a username stays the same contact, also with a new id', async () => {
  tables.contacts.push({ id: 'known', user_id: 'u1', phone: PHONE, name: 'Sara', is_blocked: false }, { id: 'other', user_id: 'u2', phone: '1', wa_user_id: USER })
  await username(PHONE, { id: 'k1', text: { body: 'one' } })
  await username(null, { id: 'k2', text: { body: 'two' } })
  assert.deepEqual(tables.messages.map(m => m.contact_id), ['known', 'known'])
  await username(null, { id: 'k3', type: 'system', system: { type: 'user_changed_user_id', user_id: 'TR.99', previous_user_id: USER, body: 'x' } })
  assert.deepEqual([tables.messages.length, tables.contacts[0].wa_user_id, tables.contacts[1].wa_user_id], [2, 'TR.99', USER])
  // Blocked stays blocked without the number.
  tables.contacts[0].wa_user_id = USER; tables.contacts[0].is_blocked = true
  await username(null, { id: 'k4', text: { body: 'three' } })
  assert.equal(tables.messages.length, 2)
})

test('a message to a hidden customer goes to the id Meta gave, never to its digits', async () => {
  const { metaRecipient, parseWebhookPayload } = await import('../../lib/whatsapp')
  assert.deepEqual([metaRecipient(`${USER}@lid`), metaRecipient('+20 100 000 0001')], [{ recipient: USER }, { to: PHONE }])
  assert.throws(() => metaRecipient(LID))
  const { phoneVariants, isInWindow } = await import('../../lib/wa-smart-send')
  assert.deepEqual(phoneVariants(`${USER}@lid`), [`${USER}@lid`])
  tables.contacts.push({ id: 'h', user_id: 'u1', phone: `${USER}@lid` })
  tables.messages.push({ id: 'm', user_id: 'u1', contact_id: 'h', instance_id: CLOUD, direction: 'inbound', created_at: new Date().toISOString() })
  assert.deepEqual([await isInWindow('u1', `${USER}@lid`, CLOUD), await isInWindow('u1', USER.slice(3), CLOUD)], [true, false])
  const { countryOfPhone } = await import('../../lib/number-health/countries')
  assert.deepEqual([countryOfPhone(`${USER}@lid`)?.market, countryOfPhone(LID), countryOfPhone(PHONE)?.iso2], ['TR', null, 'EG'])
  const { normalizePhone } = await import('../../lib/integrations/util')
  assert.equal(normalizePhone('TR.123456789012@lid'), '')
  const { mergeInto } = await import('../../lib/channels/server')
  tables.contacts.push({ id: 'h2', user_id: 'u1', phone: 'TR.7@lid', wa_user_id: 'TR.7' }, { id: 'n2', user_id: 'u1', phone: '201000000009' })
  await mergeInto((await import('../../lib/supabase')).supabaseAdmin(), 'u1', 'n2', 'h2')
  assert.equal(tables.contacts.find(c => c.id === 'n2')!.wa_user_id, 'TR.7')
  const status = (s: Row) => parseWebhookPayload({ entry: [{ changes: [{ field: 'messages', value: { statuses: [s] } }] }] }).statuses[0].recipientId
  assert.deepEqual([status({ recipient_user_id: USER }), status({ recipient_id: PHONE, recipient_user_id: USER })], [`${USER}@lid`, PHONE])
})

test('a message that waited keeps its time, counts as unread and gets no late answer', async () => {
  await event({ messageId: 'd0', text: 'first' })
  const conv = tables.conversation_assignments[0]
  conv.last_read_at = new Date().toISOString()
  const at = ago(600)
  await event({ messageId: 'd1', text: 'ten minutes ago', timestamp: at })
  const late = tables.messages.find(m => m.wa_message_id === 'd1')!
  assert.equal(Date.parse(String(late.created_at)), at * 1000)
  assert.ok(String(conv.last_read_at) < String(late.created_at))
  assert.deepEqual(bots.map(b => b.message), ['first'])

  const soon = ago(90)
  await event({ messageId: 'd2', text: 'ninety seconds ago', timestamp: soon })
  assert.equal(Date.parse(String(tables.messages.find(m => m.wa_message_id === 'd2')!.created_at)), soon * 1000)
  await meta({ id: 'c-late', type: 'text', text: { body: 'cloud, an hour ago' }, timestamp: String(ago(3600)) })
  assert.deepEqual(bots.map(b => b.message), ['first', 'ninety seconds ago'])
  assert.ok(Date.now() - Date.parse(String(tables.messages.find(m => m.wa_message_id === 'c-late')!.created_at)) > 3_500_000)
})

test('the open chat receives messages that arrived late or were edited, each once', async () => {
  (await import('../../lib/auth') as Record<string, unknown>).requireMemberAccess = async () => ({ userId: 'u1' })
  const updates = (await import('../../pages/api/inbox/updates')).default
  const poll = async (after?: string) => {
    let body: any
    const res = { ...reply(), setHeader() {}, json(b: unknown) { body = b; return this } }
    await updates({ method: 'GET', query: { after }, headers: {} } as any, res as any)
    return { ids: body.messages.map((m: Row) => m.wa_message_id), cursor: body.cursor }
  }
  await event({ messageId: 'u1', text: 'size 42' })
  tables.messages[0].created_at = new Date(Date.now() - 600_000).toISOString()
  const start = new Date(Date.now() - 1000).toISOString()
  await event({ messageId: 'u2', text: 'an hour ago', timestamp: ago(3600) })
  await event({ messageId: 'u1', text: 'size 43' }, 'message_edited')
  await event({ messageId: 'u3', text: 'now' })
  const first = await poll(start)
  assert.deepEqual(first.ids, ['u2', 'u1', 'u3'])
  assert.ok(first.cursor > start)
  // Nothing new later on.
  assert.deepEqual((await poll(new Date(Date.now() + 60_000).toISOString())).ids, [])
})

test('a contact with a hidden number is left out of campaigns and counted', async () => {
  const { countCampaignAudience, countHiddenNumbers } = await import('../../lib/segments')
  for (const phone of [PHONE, LID, '99@lid']) tables.contacts.push({ id: phone, user_id: 'u1', phone, is_blocked: false, opted_out: false, tags: [] })
  assert.deepEqual([await countCampaignAudience('u1', {}), await countHiddenNumbers('u1', {})], [1, 2])
})

test('a message that could not be saved is asked for again, and saved only once', async () => {
  const saved = tables.messages
  delete tables.messages
  assert.equal(await event({ messageId: 'f1', text: 'hello' }), 500)
  assert.equal(await meta({ id: 'f2', type: 'text', text: { body: 'hello' } }), 500)
  tables.messages = saved
  for (let i = 0; i < 2; i++) {
    assert.equal(await event({ messageId: 'f1', text: 'hello' }), 200)
    assert.equal(await meta({ id: 'f2', type: 'text', text: { body: 'hello there' } }), 200)
  }
  assert.deepEqual(contents(), ['hello', 'hello there'])
  assert.equal(tables.contacts.length, 1)
})

test('an edited message shows its new text; nobody can change the message of someone else', async () => {
  await event({ messageId: 'e1', text: 'size 42' })
  await event({ messageId: 'e1', text: 'size 43' }, 'message_edited')
  await event({ messageId: 'e1', text: 'never', from: '201000000009' }, 'message_edited')
  await event({ messageId: 'unknown', text: 'nothing' }, 'message_edited')
  assert.deepEqual(tables.messages.map(m => [m.content, (m.meta as Row).edited]), [['size 43', true]])
  await meta({ id: 'e2', type: 'text', text: { body: 'two' } })
  await meta({ id: 'e3', type: 'edit', edit: { original_message_id: 'e2', message: { type: 'text', text: { body: 'three' } } } })
  assert.deepEqual(contents(), ['size 43', 'three'])
  assert.deepEqual(bots.map(b => b.message), ['size 42', 'two'])
})

test('Cloud API: reactions and other notices are not messages; captions and contact cards are readable', async () => {
  assert.equal(await meta(
    { id: 'n1', type: 'reaction', reaction: { message_id: 'x', emoji: 'X' } },
    { id: 'n2', type: 'system', system: { type: 'user_changed_number' } },
    { id: 'n3', type: 'unsupported', unsupported: { type: 'poll_update' }, errors: [{ code: 131051 }] },
    { id: 'n4', type: 'revoke', revoke: { original_message_id: 'x' } },
  ), 200)
  assert.deepEqual([tables.messages.length, tables.contacts.length], [0, 0])
  await meta({ id: 'k1', type: 'contacts', contacts: [{ name: { formatted_name: 'Omar Ali' }, phones: [{ phone: '+20 100 000 0002' }, { wa_id: '201000000003' }] }, { name: { formatted_name: 'Mona' } }] })
  await meta({ id: 'k2', type: 'unsupported', errors: [{ code: 131051 }] })
  assert.deepEqual(contents(), ['Omar Ali: +20 100 000 0002, +201000000003\nMona', '[unsupported]'])
  assert.equal(bots.length, 0)
  await meta({ id: 'k3', type: 'image', image: { caption: 'in blue please' } }, { id: 'k4', type: 'document', document: { filename: 'a.pdf', caption: 'a.pdf' } }, { id: 'k5', type: 'audio', audio: { voice: true } })
  assert.deepEqual(bots.map(b => b.message), ['in blue please', '[document]', '[audio]'])
  assert.equal(tables.messages.at(-1)!.type, 'ptt')
})

// ── Words with two meanings ──────────────────────────────────────────────────
const order = () => ({ id: '33333333-3333-4333-8333-333333333333', user_id: 'u1', source: 'manual', order_number: '77', phone: PHONE, customer_name: 'Sara', status: 'awaiting_reply', instance_id: QR, language: 'ar', total: 10, currency: 'SAR', sent_at: new Date().toISOString() })
const recurring = () => ({ id: 's1', user_id: 'u1', customer_phone: PHONE, status: 'active', language: 'ar', next_run_on: day(2), last_reminded_for: day(2), remind_days_before: 2, interval_unit: 'week', interval_count: 1 })

for (const [name, say] of [
  ['QR', (text: string) => event({ messageId: `w-${text}`, text })],
  ['Cloud API', (text: string) => meta({ id: `w-${text}`, type: 'button', button: { text, payload: text } })],
] as const) {
  test(`${name}: "إلغاء" cancels the order that waits for an answer; the person stays subscribed`, async () => {
    tables.crm_orders.push(order())
    await say('إلغاء')
    assert.equal(tables.crm_orders[0].status, 'cancelled')
    assert.equal(!!contact(PHONE)!.opted_out, false)
    assert.equal(sent.length, 1)
    assert.match(sent[0].text, /77/)
    // Nothing is open any more: now the word means what it always did.
    await say('الغاء')
    assert.equal(contact(PHONE)!.opted_out, true)
  })

  test(`${name}: "إيقاف" and "تأجيل" pause the recurring order of the last reminder; the person stays subscribed`, async () => {
    for (const word of ['إيقاف', 'تأجيل']) {
      tables.commerce_subscriptions = [recurring()]
      await say(word)
      assert.equal(tables.commerce_subscriptions[0].status, 'paused', word)
      assert.equal(!!contact(PHONE)!.opted_out, false, word)
    }
    assert.equal(sent.length, 2)
    assert.deepEqual(bots, [])
  })

  test(`${name}: without an open question the opt-out words work, and STOP always does`, async () => {
    tables.commerce_subscriptions = [{ ...recurring(), last_reminded_for: day(-20), next_run_on: day(10) }]
    tables.crm_orders.push({ ...order(), sent_at: new Date(Date.now() - 8 * 86_400_000).toISOString() })
    await say('إيقاف')
    assert.equal(contact(PHONE)!.opted_out, true)
    assert.equal(tables.commerce_subscriptions[0].status, 'active')
    assert.equal(tables.crm_orders[0].status, 'awaiting_reply')

    contact(PHONE)!.opted_out = false
    tables.crm_orders = [order()]
    await say('STOP')
    assert.equal(contact(PHONE)!.opted_out, true)
    assert.equal(tables.crm_orders[0].status, 'awaiting_reply')
  })
}

// ── Messages with several files (Messenger, MMS) ─────────────────────────────
const SMS_TOKEN = 'a'.repeat(48)
const account = (row: Row) => ({ user_id: 'u1', name: 'n', config: {}, secrets: {}, webhook_token: '', status: 'active', ...row })
const files = () => attachmentsOf(JSON.parse(JSON.stringify(tables.messages.at(-1)!.meta).replace(/http:/g, 'https:')))
/** Pictures of the sender's servers (a public address, nothing is really called) and our own file storage. */
function withFiles(t: { after: (fn: () => void) => void }, pictures: (url: string, signal?: AbortSignal) => Promise<Response>) {
  const real = globalThis.fetch
  globalThis.fetch = (async (input: any, init?: any) => {
    const url = String(input?.url || input)
    if (url.startsWith(`${db.url}/storage/v1/bucket`)) return Response.json([{ id: 'wa-media', name: 'wa-media' }])
    if (url.startsWith(`${db.url}/storage/`)) return Response.json({ Id: '1', Key: 'k' })
    return url.startsWith('https://') ? pictures(url, init?.signal) : real(input, init)
  }) as typeof fetch
  t.after(() => { globalThis.fetch = real })
}
const picture = async () => new Response(Buffer.from([0xff, 0xd8, 0xff, 0x01]), { headers: { 'content-type': 'image/jpeg' } })

async function messenger(mid: string, urls: string[]) {
  process.env.META_APP_SECRET = 'app-secret'
  const handler = (await import('../../pages/api/channels/webhooks/meta')).default
  const raw = Buffer.from(JSON.stringify({ object: 'page', entry: [{ id: 'PAGE1', messaging: [{ sender: { id: 'P1' }, recipient: { id: 'PAGE1' }, timestamp: Date.now(), message: { mid, attachments: urls.map(url => ({ type: 'image', payload: { url } })) } }] }] }))
  const res = reply()
  await handler(Object.assign(Readable.from([raw]), { method: 'POST', headers: { 'x-hub-signature-256': `sha256=${createHmac('sha256', 'app-secret').update(raw).digest('hex')}` } }) as any, res as any)
  delete process.env.META_APP_SECRET
  return res.statusCode
}

test('Messenger: three photos in one message are three files in the thread', async t => {
  Object.assign(tables, { channel_accounts: [account({ id: 'm1', channel: 'messenger', provider: 'meta', external_id: 'PAGE1' })], channel_identities: [] })
  withFiles(t, picture)
  assert.equal(await messenger('mid1', ['https://93.184.216.34/1.jpg', 'https://93.184.216.34/2.jpg', 'https://93.184.216.34/3.jpg']), 200)
  const [m] = tables.messages
  assert.deepEqual([tables.messages.length, m.type, m.content], [1, 'image', '[image]'])
  assert.equal(new Set(files().map(f => f.url)).size, 3)
  assert.equal((m.meta as any).attachments[0].url, m.media_url)
})

test('a file that cannot be loaded is named on the message; one that is late follows', async t => {
  Object.assign(tables, { channel_accounts: [account({ id: 'm1', channel: 'messenger', provider: 'meta', external_id: 'PAGE1' })], channel_identities: [], channel_file_jobs: [] })
  withFiles(t, (url, signal) => /gone/.test(url) ? Promise.resolve(new Response('no', { status: 404 }))
    : /slow/.test(url) ? new Promise((_, no) => signal?.addEventListener('abort', () => no(new Error('aborted')))) : picture())
  const { handleChannelInbound } = await import('../../lib/channels/server')
  const { parseMetaWebhook } = await import('../../lib/channels/core')
  const msg = parseMetaWebhook({ object: 'page', entry: [{ id: 'PAGE1', messaging: [{ sender: { id: 'P1' }, recipient: { id: 'PAGE1' }, message: { mid: 'mid2', attachments: ['gone', 'ok', 'slow'].map(n => ({ type: n === 'ok' ? 'image' : 'video', payload: { url: `https://93.184.216.34/${n}` } })) } }] }] }).messages[0]
  assert.equal(await handleChannelInbound(tables.channel_accounts[0] as any, msg, { deadline: Date.now() + 1000 }), 'stored')
  const meta = () => tables.messages[0].meta as any
  assert.deepEqual([tables.messages[0].type, files().length, meta().attachments_skipped.length, meta().files_pending], ['image', 1, 1, 1])
  assert.deepEqual(tables.channel_file_jobs.map(j => (j.files as any[]).map(f => f.url)), [['https://93.184.216.34/slow']])
  // The next run gets it: the message then has both, and nothing is on its way any more.
  withFiles(t, picture)
  const { runFileJobs } = await import('../../lib/channels/files')
  assert.deepEqual(await runFileJobs(20_000), { jobs: 1, stored: 1, skipped: 0, later: 0 })
  assert.deepEqual([files().length, meta().files_pending, tables.channel_file_jobs.length], [2, undefined, 0])
})

test('Twilio: every picture of an MMS is kept', async t => {
  Object.assign(tables, { channel_accounts: [account({ id: 's1', channel: 'sms', provider: 'twilio', external_id: '15550000001', webhook_token: SMS_TOKEN, config: { account_sid: 'AC1' }, secrets: { auth_token: 'tok' } })], channel_identities: [] })
  withFiles(t, picture)
  const realGet = axios.get
  axios.get = (async () => ({ data: Buffer.from([0xff, 0xd8, 0xff, 0x01]), headers: {} })) as any
  t.after(() => { axios.get = realGet })
  const { twilioSignature } = await import('../../lib/channels/core')
  const handler = (await import('../../pages/api/channels/webhooks/sms/[token]')).default
  const { appBaseUrl } = await import('../../lib/email')
  const url = `/api/channels/webhooks/sms/${SMS_TOKEN}`
  const body: Record<string, string> = { From: '+15550000002', To: '+15550000001', MessageSid: 'SM1', Body: 'these three', NumMedia: '3' }
  for (const i of [0, 1, 2]) { body[`MediaUrl${i}`] = `https://api.twilio.com/${i}`; body[`MediaContentType${i}`] = 'image/jpeg' }
  const res = Object.assign(reply(), { setHeader() {} })
  await handler({ method: 'POST', url, query: { token: SMS_TOKEN }, body, headers: { 'x-twilio-signature': twilioSignature('tok', `${appBaseUrl()}${url}`, body) } } as any, res as any)
  assert.deepEqual([res.statusCode, tables.messages.length, tables.messages[0]?.content, files().length], [200, 1, 'these three', 3])
})

test('receipts of one customer do not touch the messages of another, and "delivered" never takes back "read"', async () => {
  const at = (m: number) => new Date(Date.now() - m * 60_000).toISOString()
  const out = (id: string, contact_id: string, minutes: number, status = 'sent') => ({ id, user_id: 'u1', channel_account_id: 'm1', contact_id, direction: 'outbound', status, wa_message_id: `ch:m1:${id}`, created_at: at(minutes) })
  Object.assign(tables, {
    channel_accounts: [account({ id: 'm1', channel: 'instagram', provider: 'meta', external_id: 'IG1' })],
    channel_identities: [{ id: 'i1', channel_account_id: 'm1', external_id: 'P1', contact_id: 'c1' }],
  })
  const { applyMetaReceipt } = await import('../../lib/channels/server')
  const { storedMessageId } = await import('../../lib/channels/core')
  tables.messages = [out('a', 'c1', 30), out('b', 'c1', 20), out('c', 'c1', 10), out('d', 'c2', 25)].map(m => ({ ...m, wa_message_id: storedMessageId('m1', m.id) }))
  const states = () => tables.messages.map(m => m.status)
  await applyMetaReceipt(tables.channel_accounts[0] as any, { customerId: 'P1', kind: 'read', mids: ['b'], watermark: null })
  assert.deepEqual(states(), ['read', 'read', 'sent', 'sent'])
  await applyMetaReceipt(tables.channel_accounts[0] as any, { customerId: 'P1', kind: 'delivery', mids: ['b', 'c'], watermark: null })
  assert.deepEqual(states(), ['read', 'read', 'delivered', 'sent'])
})

test('a message that could not be stored is asked for again, but not for ever', async () => {
  const { askAgain } = await import('../../lib/channels/server')
  const now = Date.now()
  assert.deepEqual([askAgain('failed', { timestamp: now }), askAgain('failed', { timestamp: now - 20 * 60_000 }), askAgain('duplicate', { timestamp: now }), askAgain('blocked', { timestamp: now })], [true, false, false, false])
})
