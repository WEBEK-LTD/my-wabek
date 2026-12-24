// The same WhatsApp chat imported again, and undoing it, against an in-memory PostgREST.
import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { NextApiHandler, NextApiRequest, NextApiResponse } from 'next'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'
import { chatToNotes, newestNotes, parseWhatsAppChat, planChat } from '../../lib/integrations/importers/whatsapp-chat'

const OWNER = randomUUID()
const tables: Record<string, Row[]> = {
  users: [{ id: OWNER, plan_id: 'biz' }], plans: [{ id: 'biz', name: 'Business' }], contacts: [], contact_import_jobs: [], contact_import_items: [], crm_notes: [],
  system_settings: [], governance_settings: [], whatsapp_instances: [{ id: 'n', user_id: OWNER, phone_number: '966500000000', is_default: true }], audit_logs: [],
}
let db: FakeDb
let chat: NextApiHandler
let server: typeof import('../../lib/integrations/import-server')
let scope: typeof import('../../lib/governance/scope')
let client: ReturnType<typeof import('../../lib/supabase').supabaseAdmin>
let failNotes = false

async function call(body: Row): Promise<{ status: number; json: Record<string, any> }> { // eslint-disable-line @typescript-eslint/no-explicit-any
  // The embedded rows of the lookup of earlier notes (the fake database has no joins).
  for (const i of tables.contact_import_items) {
    i.crm_notes = tables.crm_notes.find(n => n.id === i.note_id) || null
    i.contact_import_jobs = tables.contact_import_jobs.find(j => j.id === i.job_id)
    i['contact_import_jobs.source'] = 'whatsapp_chat'
  }
  const out = { status: 200, json: {} }
  const res = { status(n: number) { out.status = n; return this }, json(d: Record<string, unknown>) { out.json = d; return this }, setHeader() { return this }, end() { return this } }
  await chat({ method: 'POST', body, query: {}, headers: {} } as unknown as NextApiRequest, res as unknown as NextApiResponse)
  return out
}
const notesOf = (text: string) => chatToNotes(parseWhatsAppChat(text).messages, { offsetMin: 180, heading: d => `WhatsApp chat — ${d}` })
const DAY1 = '13/12/2026, 10:00 - Mona: hello\n13/12/2026, 10:05 - Shop: hi\n'
const DAY2 = '14/12/2026, 09:00 - Mona: price?\n'
const MORE = '14/12/2026, 11:00 - Shop: 250\n15/12/2026, 08:00 - Mona: ok\n'
const bodies = () => tables.crm_notes.map(n => String(n.body).split('\n').slice(1).join('|')).sort()

before(async () => {
  db = await startFakeDb(tables, { rpc: { crm_contacts_in_use: () => [], contact_import_delete: a => { tables.contacts = tables.contacts.filter(c => !(a.p_ids as string[]).includes(String(c.id))); return (a.p_ids as string[]).length } } })
  process.env.NEXT_PUBLIC_SUPABASE_URL = db.url
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test'
  const real = globalThis.fetch
  globalThis.fetch = (async (url: string, init: { method?: string }) => (failNotes && init?.method === 'POST' && String(url).includes('/crm_notes') ? new Response('{"message":"down"}', { status: 500 }) : real(url, init))) as never
  server = await import('../../lib/integrations/import-server')
  scope = await import('../../lib/governance/scope')
  const user = { userId: OWNER, actualUserId: OWNER }
  Object.defineProperty(server, 'importAuth', { value: async () => user })
  Object.defineProperty(await import('../../lib/middleware'), 'checkPlanLimit', { value: async () => ({ allowed: true, limit: -1, current: 0 }) })
  Object.defineProperty(await import('../../lib/middleware'), 'logAction', { value: async () => {} })
  Object.defineProperty(await import('../../lib/outgoing-webhooks'), 'newContact', { value: async () => {} })
  client = (await import('../../lib/supabase')).supabaseAdmin()
  chat = (await import('../../pages/api/integrations/import/whatsapp-chat')).default
})
beforeEach(() => { for (const t of ['contacts', 'contact_import_jobs', 'contact_import_items', 'crm_notes']) tables[t].length = 0; failNotes = false })
after(async () => { await db.close() })

test('the newest part of a long chat is kept, and only as much as one request takes', () => {
  const notes = Array.from({ length: 10 }, (_, i) => ({ at: '2026-01-01T00:00:00Z', body: `${i}` + 'م'.repeat(500) }))
  const kept = newestNotes(notes, 3200)
  assert.deepEqual(kept.map(n => n.body[0]), ['7', '8', '9'])
  assert.equal(newestNotes(notes).length, 10)
})

test('plan: another chat with the same customer and edited notes stay', () => {
  const [fresh] = notesOf(DAY1)
  const old = { id: 'n1', item: 'i1', created_at: fresh.at, author_id: null, edited: false }
  assert.equal(planChat([fresh], [{ ...old, body: 'WhatsApp chat — 2026-12-13\n[12:00] Mona: other number' }]).replaced, 0)
  assert.deepEqual(planChat([fresh], [{ ...old, body: fresh.body.replace('WhatsApp chat', 'محادثة واتساب') }]), { add: [], unchanged: 1, replaced: 0 })
  assert.equal(planChat([fresh], [{ ...old, body: fresh.body + '\nmine', edited: true }]).replaced, 0)
})

test('the same chat again: nothing twice, longer days replaced, and undoing brings the earlier notes back', async () => {
  const one = await call({ notes: notesOf(DAY1 + DAY2), messages: 3, customer: 'Mona', phone: '0501234567', file_name: 'a.txt' })
  assert.equal(one.status, 200)
  assert.deepEqual([tables.contacts[0].phone, tables.contacts[0].source_detail], ['966501234567', { from: 'whatsapp_chat', job_id: one.json.job_id }])
  assert.equal(tables.crm_notes.length, 2)

  const same = await call({ notes: notesOf(DAY1 + DAY2), messages: 3, phone: '+966 50 123 4567', dry_run: true })
  assert.deepEqual([same.json.contact, same.json.notes, same.json.unchanged, same.json.replaced], ['existing', 0, 2, 0])

  const two = await call({ notes: notesOf(DAY1 + DAY2 + MORE), messages: 5, phone: '966501234567' })
  assert.deepEqual([two.json.notes, two.json.unchanged, two.json.replaced], [2, 1, 1])
  assert.deepEqual(bodies(), ['[08:00] Mona: ok', '[09:00] Mona: price?|[11:00] Shop: 250', '[10:00] Mona: hello|[10:05] Shop: hi'])
  // Deleting a note empties its item, as the foreign key does.
  for (const i of tables.contact_import_items) if (i.note_id && !tables.crm_notes.some(n => n.id === i.note_id)) i.note_id = null
  for (const i of tables.contact_import_items) i.contact_import_jobs = tables.contact_import_jobs.find(j => j.id === i.job_id)

  const undone = await server.rollbackImport(client, OWNER, String(two.json.job_id), OWNER, { access: scope.FULL_ACCESS })
  assert.equal(undone.notes, 2)
  assert.deepEqual(bodies(), ['[09:00] Mona: price?', '[10:00] Mona: hello|[10:05] Shop: hi'])
  const back = tables.crm_notes.find(n => String(n.body).includes('price'))!
  assert.ok(tables.contact_import_items.some(i => i.job_id === one.json.job_id && i.note_id === back.id), 'the first import can be undone too')
})

test('an import that stops half way is marked failed and can be undone; a number that cannot be one is refused', async () => {
  assert.equal((await call({ notes: notesOf(DAY1), phone: '123' })).json.code, 'invalid_phone')
  assert.equal(tables.contact_import_jobs.length, 0)
  failNotes = true
  const r = await call({ notes: notesOf(DAY1), messages: 2, customer: 'Mona', phone: '966501234567' })
  assert.equal(r.status >= 500, true)
  const job = tables.contact_import_jobs[0]
  assert.deepEqual([job.status, job.created_count, job.notes_count], ['failed', 1, 0])
  Object.assign(job, { created_at: new Date(Date.now() - 1000).toISOString(), rolled_back_at: null, rollback_result: null, dry_run: false })
  const undone = await server.rollbackImport(client, OWNER, String(job.id), OWNER, { access: scope.FULL_ACCESS })
  assert.equal(undone.deleted, 1)
  assert.equal(tables.contacts.length, 0)
})
