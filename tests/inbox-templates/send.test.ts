// Approved templates sent from the inbox: the route against an in-memory
// database and a stand-in for Meta's Graph API. lib modules are loaded after
// the database is up: lib/supabase reads its address once.
import test, { after, before, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import axios from 'axios'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'
import { templateRequest, tplLink, TPL_HEADER } from '../../mobile/src/lib/inbox/logic'
import type { Template } from '../../mobile/src/lib/types'

const OWNER = '11111111-1111-4111-8111-111111111111'
const NUMBER = '22222222-2222-4222-8222-222222222222'
const CONTACT = '33333333-3333-4333-8333-333333333333'
const messages: Row[] = []
const tables: Record<string, Row[]> = {
  users: [{ id: OWNER, email: 'owner@example.com', role: 'user', is_active: true, sub_account_of: null, token_version: 0, plan_id: 'pro' }],
  plans: [{ id: 'pro', name: 'Pro', max_messages: -1 }],
  whatsapp_instances: [{ id: NUMBER, user_id: OWNER, instance_type: 'cloud_api', phone_number_id: '100', waba_id: '200', access_token: 't', status: 'connected' }],
  contacts: [{ id: CONTACT, user_id: OWNER, phone: '201000000000', name: 'Customer', opted_out: false, is_blocked: false }],
  messages, conversation_assignments: [], system_settings: [], team_members: [],
}
const body = { type: 'BODY', text: 'Your order {{1}} is ready.' }
const approved = (name: string, ...components: object[]) => ({ name, language: 'en', status: 'APPROVED', category: 'UTILITY', components })
const image = { type: 'HEADER', format: 'IMAGE', example: { header_handle: ['https://example.com/sample.jpg'] } }
const track = { type: 'BUTTONS', buttons: [{ type: 'QUICK_REPLY', text: 'Thanks' }, { type: 'URL', text: 'Track', url: 'https://shop.example/orders/{{1}}' }] }
const templates = [
  approved('plain', body),
  approved('photo', image, body, track),
  approved('invoice', { type: 'HEADER', format: 'DOCUMENT' }, body),
  approved('greeting', { type: 'HEADER', format: 'TEXT', text: 'Hello {{customer}}' }, { type: 'BODY', text: 'Welcome back.' }),
  approved('coupon', body, { type: 'BUTTONS', buttons: [{ type: 'COPY_CODE', text: 'Copy offer code' }] }),
]
/** Components of the templates Meta was asked to send. */
const sent: unknown[] = []
let db: FakeDb
let lib: typeof import('../../lib/campaign-templates')
let token: string
let send: (template: object) => ReturnType<typeof call>

async function call(route: string, req: object) {
  const { default: handler } = await import(`../../pages/api/whatsapp/${route}`)
  const out = { status: 200, body: {} as Row }
  const res = { status(code: number) { out.status = code; return res }, json(data: Row) { out.body = data; return res }, end() {}, setHeader() {}, getHeader() {} }
  await handler({ url: `/api/whatsapp/${route}`, headers: { authorization: `Bearer ${token}` }, cookies: {}, query: {}, socket: {}, ...req }, res)
  return out
}

before(async () => {
  db = await startFakeDb(tables)
  process.env.NEXT_PUBLIC_SUPABASE_URL = db.url
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test'
  process.env.JWT_SECRET = 'inbox-templates-test-secret-0123456789'
  axios.defaults.adapter = async config => {
    const reply = (data: unknown) => ({ data, status: 200, statusText: 'OK', headers: {}, config })
    if (config.method === 'get') return reply({ data: templates })
    sent.push(JSON.parse(config.data).template.components)
    return reply({ messages: [{ id: `wamid.${sent.length}` }] })
  }
  lib = await import('../../lib/campaign-templates')
  const { signToken } = await import('../../lib/auth')
  token = await signToken({ userId: OWNER, email: 'owner@example.com', role: 'user', tv: 0 } as never)
  send = template => call('chat-send', { method: 'POST', body: { instance_id: NUMBER, to: '201000000000', contact_id: CONTACT, template } })
})
beforeEach(() => { sent.length = 0; messages.length = 0 })
after(() => db.close())

const text = (value: string) => ({ type: 'text', text: value })
const url = 'https://127.0.0.1/storage/v1/object/public/wa-media/7f3c'
const PLAIN = { name: 'plain', language: 'en', params: ['A-17'] }
const PHOTO = {
  name: 'photo', language: 'en', params: ['A-17'],
  header_media: { type: 'image', url, filename: 'parcel.jpg', mime_type: 'image/jpeg' },
  button_params: [{ index: 1, text: 'A-17' }],
}
const GREETING = { name: 'greeting', language: 'en', params: [], header_params: { customer: 'Sara' } }

test('a template with an image and a dynamic link goes out complete, and the thread keeps the image', async () => {
  assert.equal((await send(PHOTO)).status, 200)
  assert.deepEqual(sent, [[
    { type: 'header', parameters: [{ type: 'image', image: { link: url } }] },
    { type: 'body', parameters: [text('A-17')] },
    { type: 'button', sub_type: 'url', index: '1', parameters: [text('A-17')] },
  ]])
  assert.deepEqual(messages.map(m => [m.type, m.content, m.media_url, m.media_filename]), [['image', 'Your order A-17 is ready.', url, 'parcel.jpg']])
})

test('the customer sees the name of the uploaded document, and a header variable keeps its own name', async () => {
  await send({ ...PLAIN, name: 'invoice', header_media: { type: 'document', url, filename: 'Invoice 17.pdf' } })
  await send(GREETING)
  assert.deepEqual(sent, [
    [{ type: 'header', parameters: [{ type: 'document', document: { link: url, filename: 'Invoice 17.pdf' } }] }, { type: 'body', parameters: [text('A-17')] }],
    [{ type: 'header', parameters: [{ ...text('Sara'), parameter_name: 'customer' }] }],
  ])
})

test('the app builds these requests from the list of templates', async () => {
  const list = (await call('templates', { method: 'GET', query: { instance_id: NUMBER } })).body.templates as Template[]
  const request = (name: string, values: Record<string, string>, media: Parameters<typeof templateRequest>[2] = null) =>
    templateRequest(list.find(t => t.name === name)!, values, media)
  assert.deepEqual(request('plain', { 1: ' A-17 ' }), PLAIN)
  assert.deepEqual(request('photo', { 1: 'A-17', [tplLink(1)]: 'A-17' }, { url, filename: 'parcel.jpg', mime_type: 'image/jpeg' }), PHOTO)
  assert.deepEqual(request('greeting', { [TPL_HEADER]: 'Sara' }), GREETING)
})

test('the request of app 1.1.0: a text template is sent as before, one that needs more is refused without asking Meta to send it', async () => {
  assert.equal((await send(PLAIN)).status, 200)
  const refused = [await send({ ...PLAIN, name: 'photo' }), await send({ ...PLAIN, name: 'greeting', params: [] }), await send({ ...PLAIN, name: 'coupon' })]
  assert.deepEqual(refused.map(r => [r.status, r.body.code]), [[400, 'template_incomplete'], [400, 'template_incomplete'], [400, 'template_unsupported']])
  assert.deepEqual(sent, [[{ type: 'body', parameters: [text('A-17')] }]])
  assert.equal(messages[0].type, 'text')
})

test('only what Meta refuses without a value blocks a template', () => {
  const button = (type: string) => lib.templateExtras([body, { type: 'BUTTONS', buttons: [{ type, text: 'x', url: 'https://shop.example' }] }])
  assert.deepEqual(['COPY_CODE', 'FLOW', 'MPM', 'SPM'].map(b => button(b).blocked), ['code', 'form', 'products', 'products'])
  assert.deepEqual(['URL', 'PHONE_NUMBER', 'QUICK_REPLY', 'CATALOG'].map(b => [button(b).blocked, button(b).urlButtons.length]), Array(4).fill([null, 0]))
  assert.deepEqual([{ type: 'HEADER', format: 'LOCATION' }, { type: 'CAROUSEL', cards: [] }].map(c => lib.templateExtras([c, body]).blocked), ['location', 'cards'])
})

test('a campaign fills {name} per contact; what a person types is sent as typed', () => {
  const parts = { bodyParams: [], headerFormat: 'TEXT', headerParams: ['{name}'], buttonParams: [{ index: 0, text: '{name}' }] }
  const values = (c: ReturnType<typeof lib.buildTemplateComponents>) => c.map(x => (x.parameters as { text: string }[])[0].text)
  assert.deepEqual(values(lib.buildTemplateComponents({ ...parts, contact: { name: 'Sara', phone: '1', variables: null } })), ['Sara', 'Sara'])
  assert.deepEqual(values(lib.buildTemplateComponents(parts)), ['{name}', '{name}'])
})
