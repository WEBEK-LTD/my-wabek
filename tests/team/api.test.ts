// Team members through the API routes (session → route → database stand-in).
// Limited to one WhatsApp number (Team → Inboxes): what they get about a
// customer who also wrote to another number.
import test, { after, before, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'

const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'
const owner = randomUUID(), limited = randomUUID(), contact = randomUUID()
const onA = randomUUID(), onB = randomUUID(), fileA = randomUUID(), fileB = randomUUID(), upload = randomUUID()

let db: FakeDb
let signToken: typeof import('../../lib/auth').signToken

const tables: Record<string, Row[]> = {
  users: [{ id: owner, plan_id: 'biz', sub_account_of: null }, { id: limited, plan_id: null, sub_account_of: owner }]
    .map(u => ({ ...u, email: `${u.id.slice(0, 8)}@example.com`, role: 'user', is_active: true, token_version: 0, otp_mode: 'disabled' })),
  plans: [{ id: 'biz', name: 'Business', allow_contact_files: true, max_file_storage_mb: -1 }],
  contacts: [{ id: contact, user_id: owner, phone: '966500000001', name: 'Customer', created_at: '2026-01-01T00:00:00Z' }],
  whatsapp_instances: [{ id: A, user_id: owner, status: 'connected' }, { id: B, user_id: owner, status: 'connected' }],
  team_members: [{ id: randomUUID(), owner_id: owner, user_id: limited, status: 'active', role: 'admin', permissions: null, numbers_limited: true }],
  messages: [
    { id: onA, instance_id: A, direction: 'inbound', content: 'to A', created_at: '2026-01-02T00:00:00Z' },
    { id: onB, instance_id: B, direction: 'inbound', content: 'to B', created_at: '2026-01-03T00:00:00Z' },
  ].map(m => ({ ...m, user_id: owner, contact_id: contact, type: 'text', status: 'received' })),
  // 'messages.instance_id': the joined column, as PostgREST filters it.
  contact_files: [
    { id: fileA, source: 'chat', message_id: onA, 'messages.instance_id': A, created_at: '2026-01-02T00:00:00Z' },
    { id: fileB, source: 'chat', message_id: onB, 'messages.instance_id': B, created_at: '2026-01-03T00:00:00Z' },
    { id: upload, source: 'upload', message_id: null, created_at: '2026-01-01T00:00:00Z' },
  ].map(f => ({ ...f, user_id: owner, contact_id: contact, name: 'file.pdf', mime_type: 'application/pdf', size_bytes: 1, category: 'document', storage_path: null, external_url: 'https://files.example.com/f.pdf' })),
  team_member_instances: [], system_settings: [], sub_accounts: [], conversation_assignments: [],
}

before(async () => {
  db = await startFakeDb(tables)
  process.env.NEXT_PUBLIC_SUPABASE_URL = db.url
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test'
  process.env.JWT_SECRET = 'limited-member-test-secret-0123456789abcdef'
  signToken = (await import('../../lib/auth')).signToken
})
after(async () => { await db.close() })
beforeEach(() => { tables.team_member_instances = [{ member_user_id: limited, instance_id: A }] })

type Handler = (req: never, res: never) => unknown
async function call(handler: Handler, as: string, query: Row): Promise<{ status: number; body: Row; to?: string }> {
  const token = await signToken({ userId: as, email: 'x@example.com', role: 'user', tv: 0 } as never)
  const out: { status: number; body: Row; to?: string } = { status: 0, body: {} }
  const res = {
    status(s: number) { out.status = s; return res }, json(b: Row) { out.body = b; return res },
    redirect(s: number, to: string) { out.status = s; out.to = to; return res }, setHeader() { return res }, getHeader() { return undefined },
  }
  await handler({ method: 'GET', headers: { authorization: `Bearer ${token}` }, cookies: {}, query, body: {}, socket: {}, url: '/api/x' } as never, res as never)
  return out
}
const ids = (rows: unknown) => (rows as Row[]).map(r => r.id)

test('contact page: only the messages on the member’s numbers', async () => {
  const handler = (await import('../../pages/api/contacts/[id]')).default as Handler
  const all = await call(handler, owner, { id: contact })
  assert.deepEqual([all.status, ids(all.body.messages), all.body.last_instance_id], [200, [onB, onA], B])
  const own = await call(handler, limited, { id: contact })
  assert.deepEqual([own.status, ids(own.body.messages), own.body.last_instance_id], [200, [onA], A])
  // Their last number was deleted: nothing, not everything.
  tables.team_member_instances = []
  const none = await call(handler, limited, { id: contact })
  assert.deepEqual([none.status, none.body.messages, none.body.last_instance_id], [200, [], null])
})

test('customer files: media of a chat on another number is neither listed nor opened', async () => {
  const list = (await import('../../pages/api/crm/files/index')).default as Handler
  const open = (await import('../../pages/api/crm/files/[id]/download')).default as Handler
  assert.deepEqual(ids((await call(list, owner, { contact_id: contact })).body.files), [fileB, fileA, upload])
  assert.deepEqual(ids((await call(list, limited, { contact_id: contact })).body.files), [fileA, upload])
  assert.equal((await call(open, owner, { id: fileB })).status, 302)
  assert.equal((await call(open, limited, { id: fileA })).status, 302)
  assert.equal((await call(open, limited, { id: upload })).status, 302)
  assert.equal((await call(open, limited, { id: fileB })).status, 404)
})
