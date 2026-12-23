// Tickets: when the first-response clock stops, what a new priority or a
// reopened ticket does to the due times, customers without a number, surveys
// after a failed one, and the list with its counts.
import '../governance/next-stub.mjs'
import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { NextApiHandler } from 'next'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'

const OWNER = randomUUID(), NUMBER = randomUUID(), SARA = randomUUID(), INSTA = randomUUID(), T = randomUUID()
const always = { timezone: 'UTC', days: Object.fromEntries(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map(d => [d, { open: '00:00', close: '24:00' }])) }
const tables: Record<string, Row[]> = {
  plans: [{ id: 'pro', name: 'Pro', allow_helpdesk: true, allow_csat: true, max_messages: -1 }],
  users: [{ id: OWNER, email: 'o@example.com', role: 'user', is_active: true, sub_account_of: null, token_version: 0, plan_id: 'pro', name: 'Nile Clinic', language: 'en', timezone: 'Asia/Riyadh' }],
  contacts: [{ id: SARA, user_id: OWNER, name: 'Sara', phone: '966500000001' }, { id: INSTA, user_id: OWNER, name: 'Omar', phone: 'x-ig-17841400000000001' }],
  whatsapp_instances: [{ id: NUMBER, user_id: OWNER, instance_type: 'wa_web', type: 'wa_web', status: 'connected' }],
  system_settings: [], user_subscriptions: [], notifications: [], messages: [], ai_settings: [], wa_message_templates: [], conversations: [], team_members: [],
  helpdesk_settings: [], helpdesk_sla_policies: [], helpdesk_categories: [], helpdesk_tickets: [], helpdesk_ticket_events: [], helpdesk_surveys: [],
}
let db: FakeDb, token: string, up = true
let sent: { to: string; text: string }[] = []
let tk: typeof import('../../lib/crm-support/tickets')
let surveys: typeof import('../../lib/crm-support/surveys')
const routes: Record<string, NextApiHandler> = {}
const realFetch = globalThis.fetch

before(async () => {
  db = await startFakeDb(tables, { or: true })
  Object.assign(process.env, { NEXT_PUBLIC_SUPABASE_URL: db.url, SUPABASE_SERVICE_ROLE_KEY: 'service-role-test', JWT_SECRET: 'crm-test-secret-0123456789abcdef', WA_WEB_SERVER_URL: 'http://wa.invalid', WA_WEB_SERVER_SECRET: 'wa-test' })
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    if (String(url).startsWith(db.url)) return realFetch(url, init)
    const b = JSON.parse(String(init?.body || '{}'))
    if (up) sent.push({ to: String(b.to), text: String(b.message ?? b.text ?? '') })
    return new Response(JSON.stringify(up ? { success: true, messageId: 'x' } : { error: 'not connected' }), { status: up ? 200 : 503, headers: { 'Content-Type': 'application/json' } })
  }) as typeof fetch
  token = await (await import('../../lib/auth')).signToken({ userId: OWNER, email: 'o@example.com', role: 'user', tv: 0 } as never)
  tk = await import('../../lib/crm-support/tickets')
  surveys = await import('../../lib/crm-support/surveys')
  routes.list = (await import('../../pages/api/crm/tickets/index')).default
  routes.search = (await import('../../pages/api/crm/contact-search')).default
  routes.csat = (await import('../../pages/api/crm/csat')).default
})
after(async () => { globalThis.fetch = realFetch; await db.close() })
const ago = (h: number) => new Date(Date.now() - h * 3600_000).toISOString()
beforeEach(() => {
  sent = []; up = true
  tables.messages = []; tables.helpdesk_ticket_events = []; tables.helpdesk_surveys = []; tables.notifications = []
  tables.helpdesk_settings = [{ user_id: OWNER, notify_customer: true, business_hours: always, survey_enabled: false, survey_kind: 'csat', survey_trigger: 'ticket' }]
  tables.helpdesk_tickets = [{ id: T, user_id: OWNER, number: 7, subject: 'Broken lamp', status: 'open', priority: 'normal', contact_id: SARA, conversation_id: null, instance_id: null, assignee_id: null, category_id: null, source: 'manual', tags: [],
    notify_customer: true, first_response_at: null, first_response_due_at: ago(-2), resolution_due_at: ago(-20), sla_breached: false, escalation_level: 0, escalated_at: null, resolved_at: null, closed_at: null, created_at: ago(2), updated_at: ago(2) }]
})
const ticket = () => tables.helpdesk_tickets[0]
async function get(route: string, query: Record<string, string> = {}) {
  let status = 200, body: any
  const res = { status(c: number) { status = c; return res }, json(d: unknown) { body = d; return res }, setHeader() { return res }, getHeader() { return undefined }, end() { return res } }
  await routes[route]({ method: 'GET', body: {}, query, headers: { authorization: `Bearer ${token}` }, cookies: {}, socket: {} } as never, res as never)
  return { status, body }
}

test('a reply that did not go out does not stop the first-response clock', async () => {
  up = false
  const failed = await tk.commentTicket(OWNER, OWNER, T, 'We are on it', { sendToCustomer: true })
  assert.equal(failed.ok && failed.sent, false)
  assert.equal(ticket().first_response_at, null)
  up = true
  const r = await tk.commentTicket(OWNER, OWNER, T, 'We are on it', { sendToCustomer: true })
  assert.equal(r.ok && r.sent, true)
  assert.ok(ticket().first_response_at)
  assert.equal(sent.at(-1)!.to.replace(/\D/g, ''), '966500000001')
})

test('a reply that was only written in the ticket counts; a note does not', async () => {
  await tk.commentTicket(OWNER, OWNER, T, 'internal', { internal: true })
  assert.equal(ticket().first_response_at, null)
  await tk.commentTicket(OWNER, OWNER, T, 'called the customer')
  assert.ok(ticket().first_response_at)
})

test('a customer without a number is never written to on WhatsApp', async () => {
  ticket().contact_id = INSTA
  const r = await tk.commentTicket(OWNER, OWNER, T, 'Hello', { sendToCustomer: true })
  assert.equal(r.ok && r.code, 'no_whatsapp_number')
  await tk.updateTicket(OWNER, OWNER, T, { status: 'pending' })
  assert.equal(sent.length, 0)
  assert.ok(ticket().first_response_at) // no notice was due, so moving it on is the answer
})

test('a status change is the first response, unless its notice failed', async () => {
  up = false
  await tk.updateTicket(OWNER, OWNER, T, { status: 'pending' })
  assert.equal(ticket().status, 'pending')
  assert.equal(ticket().first_response_at, null)
  up = true
  await tk.updateTicket(OWNER, OWNER, T, { status: 'on_hold' })
  assert.ok(ticket().first_response_at)
})

test('a lower priority takes the late mark away, a higher one can set it', async () => {
  Object.assign(ticket(), { priority: 'urgent', first_response_at: ago(1.9), first_response_due_at: ago(1.5), resolution_due_at: ago(0.5), created_at: ago(5), sla_breached: true, escalation_level: 2, escalated_at: ago(0.4) })
  await tk.updateTicket(OWNER, OWNER, T, { priority: 'low' })
  assert.equal(ticket().sla_breached, false)
  assert.equal(ticket().escalation_level, 0)
  assert.equal(ticket().escalated_at, null)
  assert.ok(Date.parse(String(ticket().resolution_due_at)) > Date.now())
  assert.equal(Date.parse(String(ticket().first_response_due_at)) < Date.now(), true) // the answer was given: its own target stays
  await tk.updateTicket(OWNER, OWNER, T, { priority: 'urgent' })
  assert.ok(Date.parse(String(ticket().resolution_due_at)) < Date.now())
})

test('a reopened ticket gets a new resolution time', async () => {
  Object.assign(ticket(), { status: 'resolved', resolved_at: ago(100), first_response_at: ago(199), created_at: ago(200), resolution_due_at: ago(170), sla_breached: true, escalation_level: 2 })
  await tk.updateTicket(OWNER, OWNER, T, { status: 'open' })
  assert.ok(Date.parse(String(ticket().resolution_due_at)) > Date.now() + 3600_000)
  assert.equal(ticket().sla_breached, false)
  assert.equal(ticket().resolved_at, null)
})

test('a survey that failed does not use up the day; one that arrived does', async () => {
  Object.assign(tables.helpdesk_settings[0], { survey_enabled: true })
  const send = () => surveys.maybeSendSurvey({ ownerId: OWNER, trigger: 'ticket', ticketId: T, contactId: SARA, conversationId: null, instanceId: null, agentId: null } as never)
  up = false; await send()
  assert.deepEqual(tables.helpdesk_surveys.map(s => s.status), ['failed'])
  up = true; await send(); await send()
  assert.deepEqual(tables.helpdesk_surveys.map(s => s.status || 'sent').sort(), ['failed', 'sent']) // the column's default
})

test('list: search by number or subject, counts, and the short answer for further pages', async () => {
  tables.helpdesk_tickets.push({ ...ticket(), id: randomUUID(), number: 4821, subject: 'Refund' }, { ...ticket(), id: randomUUID(), number: 9, subject: 'Order #4821 is late', status: 'closed' })
  const found = async (q: string) => (await get('list', { status: 'all', q })).body.tickets.map((t: Row) => t.number).sort()
  assert.deepEqual(await found('4821'), [4821, 9])
  assert.deepEqual(await found('#٤٨٢١'), [4821, 9])
  assert.deepEqual(await found('201000000001234'), []) // longer than a ticket number can be
  assert.deepEqual(await found('lamp'), [7])
  const full = (await get('list', { status: 'all' })).body
  assert.equal(full.counts.open, 2); assert.equal(full.counts.closed, 1)
  assert.equal((await get('list', { status: 'all', counts: '0' })).body.counts, undefined)
})

test('customer search of the pickers: names and phones only', async () => {
  const r = await get('search', { area: 'support', q: 'sar' })
  assert.deepEqual(r.body.contacts, [{ id: SARA, name: 'Sara', phone: '966500000001' }])
  assert.equal((await get('search', { area: 'billing', q: 'sar' })).status, 400)
})

test('satisfaction: 1–5 and 0–10 answers are never one figure', async () => {
  const s = (kind: string, score: number | null, status = 'answered') => ({ id: randomUUID(), user_id: OWNER, kind, score, status, agent_id: null, sent_at: ago(5), answered_at: score === null ? null : ago(4), contact: null, ticket: null })
  tables.helpdesk_surveys = [s('csat', 5), s('csat', 2), s('csat', null, 'sent'), s('nps', 10), s('nps', 9), s('nps', 0), s('csat', null, 'failed')]
  const b = (await get('csat', { days: '30' })).body
  assert.equal(b.kinds.csat.overall.csat, 50); assert.equal(b.kinds.csat.overall.average, 3.5); assert.equal(b.kinds.csat.overall.sent, 3)
  assert.equal(b.kinds.nps.overall.nps, 33.3); assert.equal(b.kinds.nps.overall.sent, 3)
  assert.deepEqual(b.overall, b.kinds.csat.overall)
  assert.equal(b.step, 'day'); assert.equal(b.kinds.csat.trend.length, 30)
  assert.equal((await get('csat', { days: '365' })).body.step, 'month')
})
