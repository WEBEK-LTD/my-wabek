// Warranty and maintenance reminders: sent once per date, during the day, and
// "sent" only when WhatsApp took them.
import '../governance/next-stub.mjs'
import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import axios from 'axios'
import type { NextApiHandler } from 'next'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'
import { reminderFailed, reminderHours } from '../../lib/crm-support/warranty-dates'

const OWNER = randomUUID(), NUMBER = randomUUID(), CONTACT = randomUUID(), OTHER = randomUUID(), W = randomUUID(), M = randomUUID()
const NOON = new Date('2026-12-14T09:00:00Z') // 12:00 in Riyadh
const MIDNIGHT = new Date('2026-12-13T21:02:00Z') // 00:02 in Riyadh
const contact = { id: CONTACT, user_id: OWNER, name: 'Sara', phone: '966500000001', contacts: null }
const joined = { name: contact.name, phone: contact.phone }

const tables: Record<string, Row[]> = {
  plans: [{ id: 'pro', name: 'Pro', allow_warranties: true, max_messages: -1 }],
  users: [{ id: OWNER, email: 'o@example.com', role: 'user', is_active: true, sub_account_of: null, token_version: 0, plan_id: 'pro', name: 'Nile Clinic', language: 'en', timezone: 'Asia/Riyadh' }],
  system_settings: [], user_subscriptions: [], notifications: [], messages: [], helpdesk_settings: [], ai_settings: [], wa_message_templates: [], conversations: [],
  contacts: [contact, { ...contact, id: OTHER, phone: '966500000002' }],
  whatsapp_instances: [], warranties: [], maintenance_plans: [],
}
let db: FakeDb, token: string
let answer: { status: number; body: unknown }
let sent: { to: string; text?: string; template?: unknown }[] = []
const routes: Record<string, NextApiHandler> = {}
const realFetch = globalThis.fetch
let run: (now: Date) => Promise<{ warranties: number; maintenance: number }>

before(async () => {
  db = await startFakeDb(tables, { or: true })
  process.env.NEXT_PUBLIC_SUPABASE_URL = db.url
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test'
  process.env.JWT_SECRET = 'crm-test-secret-0123456789abcdef'
  process.env.WA_WEB_SERVER_URL = 'http://wa.invalid'
  process.env.WA_WEB_SERVER_SECRET = 'wa-test'
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    if (String(url).startsWith(db.url)) return realFetch(url, init)
    if (answer.status === 200) sent.push({ to: String(JSON.parse(String(init?.body)).to) })
    return new Response(JSON.stringify(answer.body), { status: answer.status, headers: { 'Content-Type': 'application/json' } })
  }) as typeof fetch
  axios.defaults.adapter = async config => {
    const b = JSON.parse(String(config.data))
    sent.push({ to: b.to, text: b.text?.body, template: b.template })
    return { data: { messages: [{ id: 'wamid.x' }] }, status: 200, statusText: 'OK', headers: {}, config } as never
  }
  token = await (await import('../../lib/auth')).signToken({ userId: OWNER, email: 'o@example.com', role: 'user', tv: 0 } as never)
  run = (await import('../../lib/crm-support/warranties')).runWarrantyReminders
  routes.w = (await import('../../pages/api/crm/warranties/[id]')).default
  routes.m = (await import('../../pages/api/crm/warranties/maintenance/[id]')).default
})
after(async () => { globalThis.fetch = realFetch; await db.close() })
beforeEach(() => {
  sent = []
  answer = { status: 200, body: { success: true, messageId: 'x', messages: [{ id: 'wamid.x' }] } }
  tables.whatsapp_instances = [{ id: NUMBER, user_id: OWNER, instance_type: 'wa_web', type: 'wa_web', status: 'connected' }]
  tables.wa_message_templates = []
  tables.messages = []
  const none = { reminder_error: null, reminder_failed_at: null, reminder_retry_at: null, reminder_tried_at: null }
  tables.warranties = [{ id: W, user_id: OWNER, contact_id: CONTACT, instance_id: null, product_name: 'Air conditioner', starts_on: '2025-12-24', expires_on: '2026-12-24', remind_on: '2026-12-14', remind_days_before: 10, reminder_sent_at: null, status: 'active', contacts: joined, ...none }]
  tables.maintenance_plans = [{ id: M, user_id: OWNER, contact_id: CONTACT, instance_id: null, title: 'Filter change', interval_months: 6, next_due_on: '2026-12-20', remind_on: '2026-12-13', ends_on: null, remind_days_before: 7, reminder_sent_for: null, is_active: true, contacts: joined, ...none }]
})
const w = () => tables.warranties[0]
const m = () => tables.maintenance_plans[0]
async function call(route: 'w' | 'm', id: string, method: string, body: unknown = {}) {
  let status = 200, data: any
  const res = { status(c: number) { status = c; return res }, json(d: unknown) { data = d; return res }, setHeader() { return res }, getHeader() { return undefined }, end() { return res } }
  await routes[route]({ method, body, query: { id }, headers: { authorization: `Bearer ${token}` }, cookies: {}, socket: {} } as never, res as never)
  return { status, body: data }
}

test('day time and next tries', () => {
  assert.deepEqual(['05:59', '06:00', '16:59', '17:00'].map(x => reminderHours('Asia/Riyadh', new Date(`2026-12-14T${x}:00Z`))), [false, true, true, false])
  assert.equal(reminderHours('Nope/Zone', NOON), true)
  const later = (h: number) => new Date(NOON.getTime() + h * 3600_000)
  assert.deepEqual(reminderFailed('wa_web_disconnected', null, NOON), { reminder_error: 'wa_web_disconnected', reminder_failed_at: NOON.toISOString(), reminder_retry_at: later(1).toISOString() })
  assert.equal(reminderFailed('wa_web_disconnected', NOON.toISOString(), later(73)).reminder_retry_at, null)
  for (const e of ['outside_window', 'opted_out', 'blocked', 'no_phone', 'wa_web_timeout', '(#132001) Template name does not exist']) assert.equal(reminderFailed(e, null, NOON).reminder_retry_at, null, e)
})

test('nothing at midnight, one message each during the day', async () => {
  assert.deepEqual(await run(MIDNIGHT), { warranties: 0, maintenance: 0 })
  assert.equal(sent.length, 0)
  assert.deepEqual(await run(NOON), { warranties: 1, maintenance: 1 })
  assert.equal(w().reminder_sent_at, NOON.toISOString())
  assert.equal(m().reminder_sent_for, '2026-12-20')
  await run(NOON)
  assert.equal(sent.length, 2)
})

test('a save without a new date sends nothing again; a new date does', async () => {
  await run(NOON)
  assert.equal((await call('w', W, 'PATCH', { notes: 'x', expires_on: '2026-12-24', starts_on: '2025-12-24', contact_id: CONTACT, remind_days_before: 10 })).status, 200)
  assert.equal((await call('m', M, 'PATCH', { notes: 'x', next_due_on: '2026-12-20' })).status, 200)
  assert.ok(w().reminder_sent_at)
  assert.equal(m().reminder_sent_for, '2026-12-20')
  await call('w', W, 'PATCH', { expires_on: '2027-12-24' })
  await call('m', M, 'PATCH', { next_due_on: '2026-12-22' })
  assert.equal(w().reminder_sent_at, null)
  assert.equal(m().reminder_sent_for, null)
})

test('a number that is offline: not "sent", tried again later, and by hand', async () => {
  answer = { status: 400, body: { error: 'Instance not connected' } }
  assert.deepEqual(await run(NOON), { warranties: 0, maintenance: 0 })
  assert.equal(w().reminder_sent_at, null)
  assert.ok(w().reminder_error && w().reminder_retry_at)
  answer = { status: 200, body: { success: true, messageId: 'x' } }
  await run(new Date(NOON.getTime() + 600_000))
  assert.equal(sent.length, 0, 'not before the next try')
  assert.deepEqual(await run(new Date(NOON.getTime() + 3700_000)), { warranties: 1, maintenance: 1 })
  assert.deepEqual([w().reminder_error, m().reminder_error], [null, null])
  assert.equal((await call('w', W, 'POST')).body.ok, true)
  assert.equal(sent.length, 3)
})

test('official number: the approved template outside 24 hours, else "not delivered"', async () => {
  tables.whatsapp_instances = [{ id: NUMBER, user_id: OWNER, instance_type: 'cloud_api', type: 'cloud_api', status: 'connected', phone_number_id: '1', access_token: 't' }]
  await run(NOON)
  assert.equal(sent.length, 0)
  assert.deepEqual([w().reminder_sent_at, w().reminder_error, w().reminder_retry_at], [null, 'outside_window', null])
  tables.wa_message_templates = [{ user_id: OWNER, kind: 'support_warranty_reminder', template_name: 'warranty_end', language: 'en', variables: ['1', '2', '3', '4'] }]
  assert.equal((await call('w', W, 'POST')).body.ok, true)
  const t = sent[0].template as { name: string; components: { parameters: { text: string }[] }[] }
  assert.deepEqual([t.name, ...t.components[0].parameters.map(p => p.text)], ['warranty_end', 'Sara', 'Air conditioner', '24 December 2026', 'Nile Clinic'])
})

test('a warranty of another account cannot be sent', async () => {
  w().user_id = randomUUID()
  assert.equal((await call('w', W, 'POST')).status, 404)
  assert.equal(sent.length, 0)
})

test('the search box finds a warranty by product, serial number, customer and number', async () => {
  const { pageOf, recordSearch } = await import('../../lib/crm-support/warranties')
  assert.equal(recordSearch('  '), null)
  assert.equal(recordSearch('Fan  5'), 'record_text.ilike."%Fan 5%"')
  assert.equal(recordSearch('a,b)'), 'record_text.ilike."%a,b)%"')
  assert.equal(recordSearch('+٩٦٦ 50-000'), 'record_text.ilike."%+966 50-000%",record_text.ilike."%96650000%"')
  assert.equal(recordSearch('0501234'), 'record_text.ilike."%0501234%",record_text.ilike."%501234%"')
  assert.deepEqual(pageOf({ query: { page: '3' } }), { page: 3, limit: 50, from: 100, to: 149 })
  assert.deepEqual(pageOf({ query: { page: '-1', limit: '9999' } }), { page: 1, limit: 200, from: 0, to: 199 })
})
