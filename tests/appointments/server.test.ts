// Bookings, payments, waitlist, WhatsApp answers, events and the queue against
// an in-memory database, a fake WhatsApp server and a fake Stripe.
import '../governance/next-stub.mjs'
import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { NextApiHandler } from 'next'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'

const OWNER = randomUUID(), NUMBER = randomUUID(), SERVICE = randomUUID(), ANNA = randomUUID(), OMAR = randomUUID(), EVENT = randomUUID(), LINE = randomUUID()
const HOUR = 3600_000
const day = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].reduce<Row>((o, d) => ({ ...o, [d]: [{ start: '09:00', end: '17:00' }] }), {})
const plan: Row = { id: 'pro', name: 'Pro', allow_appointments: true, allow_booking_deposits: true, allow_queue: true, allow_events: true, max_booking_staff: -1, max_queue_lines: -1, max_events_month: -1, max_messages: -1, max_contacts: -1 }
const tables: Record<string, Row[]> = { plans: [plan] }
const down = new Set<string>()
/** 10:00 in `n` days. */
const slot = (n: number, h = 10) => { const d = new Date(Date.now() + n * 24 * HOUR); d.setUTCHours(h, 0, 0, 0); return d.toISOString() }

let db: FakeDb, client: any, token: string
let sendError: string | null = null
const sent: { to: string; text: string }[] = []
/** Checkout sessions by id. */
const stripe = new Map<string, { status: 'open' | 'expired'; payment_status: string; params: any }>()
let stripeDown = false
const realFetch = globalThis.fetch
const api: Record<string, NextApiHandler> = {}
let S: typeof import('../../lib/appointments/server'), W: typeof import('../../lib/appointments/waitlist'), E: typeof import('../../lib/appointments/events')
let Q: typeof import('../../lib/appointments/queue'), I: typeof import('../../lib/appointments/wa-inbound'), C: typeof import('../../lib/appointments/cron')

before(async () => {
  db = await startFakeDb(tables, {
    or: true, down,
    rpc: {
      event_register: (a: any) => {
        const ev = tables.crm_events.find(e => e.id === a.p_event)!
        const regs = tables.event_registrations.filter(r => r.event_id === a.p_event && r.status !== 'cancelled')
        if (ev.capacity && !a.p_over && regs.length >= Number(ev.capacity)) return []
        const row = { id: randomUUID(), user_id: ev.user_id, event_id: a.p_event, payment_id: null, ticket_sent_at: null, checked_in_at: null, cancel_reason: null, created_at: new Date().toISOString(), ...a.p_row }
        tables.event_registrations.push(row)
        return [row]
      },
      event_registration_counts: (a: any) => {
        const out: Row[] = []
        for (const r of tables.event_registrations.filter(x => a.p_events.includes(x.event_id))) {
          const c = out.find(o => o.event_id === r.event_id && o.status === r.status)
          if (c) c.n = Number(c.n) + 1; else out.push({ event_id: r.event_id, status: r.status, n: 1 })
        }
        return out
      },
      queue_join: (a: any) => {
        const mine = tables.queue_tickets.find(t => t.line_id === a.p_line && a.p_phones.includes(t.customer_phone) && ['waiting', 'called'].includes(String(t.status)))
        if (mine) return [mine]
        const row = { user_id: OWNER, line_id: a.p_line, ticket_date: a.p_date, number: tables.queue_tickets.length + 1, created_at: new Date().toISOString(), ...a.p_row }
        tables.queue_tickets.push(row)
        return [row]
      },
      hit_rate_limit: () => true,
    },
  } as never)
  Object.assign(process.env, {
    NEXT_PUBLIC_SUPABASE_URL: db.url, SUPABASE_SERVICE_ROLE_KEY: 'service-role-test', JWT_SECRET: 'appointments-test-secret-0123456789',
    ENCRYPTION_KEY: 'a'.repeat(64), WA_WEB_SERVER_URL: 'http://wa.invalid', WA_WEB_SERVER_SECRET: 'wa-test', NEXT_PUBLIC_APP_URL: 'https://app.example.com',
  })
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    if (String(url).startsWith(db.url)) return realFetch(url, init)
    if (!sendError) { const b = JSON.parse(String(init?.body || '{}')); sent.push({ to: String(b.to || b.phone || ''), text: String(b.text || b.message || b.caption || '') }) }
    return new Response(JSON.stringify(sendError ? { success: false, error: sendError } : { success: true, messageId: randomUUID() }), { status: sendError ? 503 : 200, headers: { 'Content-Type': 'application/json' } })
  }) as typeof fetch
  const Stripe = (await import('stripe')).default
  const sessions = Object.getPrototypeOf(new Stripe('sk_test_1234567890').checkout.sessions)
  Object.assign(sessions, {
    async create(params: any) {
      if (stripeDown) throw new Error('stripe down')
      const id = `cs_${randomUUID()}`
      stripe.set(id, { status: 'open', payment_status: 'unpaid', params })
      return { id, url: `https://checkout.stripe.com/${id}` }
    },
    async retrieve(id: string) { return stripe.get(id) },
    async expire(id: string) { const s = stripe.get(id)!; if (s.payment_status === 'paid' || s.status === 'expired') throw new Error('cannot expire'); s.status = 'expired'; return s },
  })
  client = (await import('@supabase/supabase-js')).createClient(db.url, 'service-role-test')
  token = await (await import('../../lib/auth')).signToken({ userId: OWNER, email: 'o@example.com', role: 'user', tv: 0 } as never)
  S = await import('../../lib/appointments/server'); W = await import('../../lib/appointments/waitlist'); E = await import('../../lib/appointments/events')
  Q = await import('../../lib/appointments/queue'); I = await import('../../lib/appointments/wa-inbound'); C = await import('../../lib/appointments/cron')
  api.one = (await import('../../pages/api/appointments/[id]')).default
  api.staff = (await import('../../pages/api/appointments/staff/[id]')).default
  api.settings = (await import('../../pages/api/appointments/settings')).default
  api.event = (await import('../../pages/api/events/[id]/index')).default
  api.publicEvent = (await import('../../pages/api/public/events/[slug]')).default
  api.publicQueue = (await import('../../pages/api/public/queue/[token]')).default
  api.manage = (await import('../../pages/api/public/booking/manage/[token]')).default
})
after(async () => { globalThis.fetch = realFetch; await db.close() })

beforeEach(async () => {
  down.clear(); sendError = null; sent.length = 0; stripe.clear(); stripeDown = false
  const staff = (id: string, name: string): Row => ({ id, user_id: OWNER, name, is_active: true, working_hours: day, sort_order: 0, member_user_id: null, google_refresh_token: null, google_pending_deletes: [], created_at: '2026-01-01T00:00:00Z' })
  Object.assign(tables, {
    users: [{ id: OWNER, email: 'o@example.com', role: 'user', is_active: true, sub_account_of: null, token_version: 0, plan_id: 'pro', name: 'Salon', company: 'Salon', language: 'en', timezone: 'UTC', phone: '+201000000001' }],
    system_settings: [], user_subscriptions: [], team_members: [], notifications: [], messages: [], contacts: [], conversations: [], consent_log: [], wa_message_templates: [], branches: [], commerce_payment_accounts: [],
    whatsapp_instances: [{ id: NUMBER, user_id: OWNER, instance_type: 'wa_web', type: 'wa_web', status: 'connected', phone_number: '201000000001', created_at: '2026-01-01T00:00:00Z' }],
    appointment_settings: [{ user_id: OWNER, slug: 'salon', business_name: 'Salon', timezone: 'UTC', currency: 'USD', message_language: 'en', reminder_offsets_min: [1440, 120] }],
    appointment_services: [{ id: SERVICE, user_id: OWNER, name: 'Haircut', duration_min: 60, price: 50, buffer_before_min: 0, buffer_after_min: 0, is_public: true, is_active: true, sort_order: 0, deposit_override: null, created_at: '2026-01-01T00:00:00Z' }],
    appointment_staff: [staff(ANNA, 'Anna')], appointment_service_staff: [], appointments: [], appointment_payments: [], appointment_time_off: [], appointment_waitlist: [], appointment_wa_sessions: [],
    crm_events: [], event_registrations: [], queue_tickets: [],
    queue_lines: [{ id: LINE, user_id: OWNER, name: 'Desk', token: 'ab12'.repeat(8), is_open: true, prefix: 'A', avg_service_min: 5, notify_ahead: 3, welcome_text: null }],
  })
  tables.appointment_settings[0].stripe_secret_key = (await import('../../lib/appointments/payments')).encryptSettingSecret(OWNER, 'stripe_secret_key', 'sk_test_1234567890abcdef')
})

async function call(name: string, method: string, query: Record<string, string> = {}, body: unknown = {}, signedIn = true) {
  let status = 200, data: any
  const res = { status(c: number) { status = c; return res }, json(d: unknown) { data = d; return res }, setHeader() { return res }, getHeader() { return undefined }, end() { return res } }
  await api[name]({ method, body, query, headers: signedIn ? { authorization: `Bearer ${token}` } : {}, cookies: {}, socket: { remoteAddress: '127.0.0.1' } } as never, res as never)
  return { status, body: data }
}
const settings = () => S.loadSettings(client, OWNER)
const book = async (phone: string, startsAt: string, more: Row = {}) => {
  const r = await S.bookAppointment(client, OWNER, await settings(), await S.planAccess(OWNER), { serviceId: SERVICE, startsAt, name: 'Sara', phone, source: 'dashboard', ...more } as never)
  assert.ok(r.ok, JSON.stringify(r))
  const row = tables.appointments.at(-1)!
  row.reminders_sent ??= [] // the column's default
  return r.ok ? r : null as never
}
const appt = () => tables.appointments[0]
const pay = (id: unknown) => { const p = tables.appointment_payments.find(x => x.id === id)!; stripe.get(String(p.external_id))!.payment_status = 'paid'; return p }
const reply = async (from: string, text: string) => I.handleSchedulingReply({ from, text, instance: tables.whatsapp_instances[0], contactId: (tables.contacts.find(c => c.phone === from)?.id as string) || null, contactName: null } as never)
const codes = () => tables.notifications.map(n => n.code)

// ── Deposits ──────────────────────────────────────────────────────────────────

test('a deposit not paid in time closes the payment page and frees the time', async () => {
  Object.assign(tables.appointment_settings[0], { deposit_type: 'fixed', deposit_value: 20 })
  const r = await book('+201111111111', slot(2), { requestDeposit: true })
  assert.equal(r.appointment.status, 'pending_payment')
  appt().hold_expires_at = new Date(Date.now() - 1000).toISOString()
  await C.runSchedulingJobs(client)
  assert.equal(appt().status, 'cancelled')
  assert.equal(stripe.get(String(tables.appointment_payments.at(-1)!.external_id))!.status, 'expired')
})

test('paid at the very last moment: the booking stands and nobody is told it was released', async () => {
  Object.assign(tables.appointment_settings[0], { deposit_type: 'fixed', deposit_value: 20 })
  const r = await book('+201111111111', slot(2), { requestDeposit: true })
  pay(r.appointment.payment_id)
  appt().hold_expires_at = new Date(Date.now() - 1000).toISOString()
  sent.length = 0
  await C.runSchedulingJobs(client)
  assert.equal(appt().status, 'confirmed')
  assert.equal(appt().deposit_status, 'paid')
  assert.equal(sent.length, 1)
})

test('paid for an appointment the business cancelled: the owner hears about the refund and can mark it', async () => {
  Object.assign(tables.appointment_settings[0], { deposit_type: 'fixed', deposit_value: 20 })
  const r = await book('+201111111111', slot(2), { requestDeposit: true })
  pay(r.appointment.payment_id)
  const c = await call('one', 'PATCH', { id: r.appointment.id }, { action: 'cancel' })
  assert.equal(c.status, 200)
  assert.equal(appt().status, 'cancelled')
  assert.equal(appt().deposit_status, 'paid')
  assert.deepEqual(codes(), ['appointments_refund_due'])
  assert.equal((await call('one', 'PATCH', { id: r.appointment.id }, { action: 'refunded' })).body.appointment.deposit_status, 'refunded')
  assert.equal(tables.appointment_payments[0].status, 'refunded')
  assert.equal((await call('one', 'PATCH', { id: r.appointment.id }, { action: 'refunded' })).status, 400)
})

test('a payment is recorded once, and again after a failure', async () => {
  Object.assign(tables.appointment_settings[0], { deposit_type: 'fixed', deposit_value: 20 })
  const r = await book('+201111111111', slot(2), { requestDeposit: true })
  const id = r.appointment.payment_id as string
  down.add('appointments')
  await assert.rejects(S.markPaymentPaid(client, id))
  assert.equal(tables.appointment_payments[0].status, 'pending')
  down.clear(); sent.length = 0
  await Promise.all([S.markPaymentPaid(client, id), S.markPaymentPaid(client, id)])
  assert.equal(appt().status, 'confirmed')
  assert.equal(sent.length, 1)
})

test('sending the payment message again keeps an open link and replaces a closed one', async () => {
  Object.assign(tables.appointment_settings[0], { deposit_type: 'fixed', deposit_value: 20 })
  const r = await book('+201111111111', slot(2), { requestDeposit: true })
  sent.length = 0
  assert.equal((await call('one', 'PATCH', { id: r.appointment.id }, { action: 'resend' })).status, 200)
  assert.ok(sent[0].text.includes(r.payUrl!))
  tables.appointment_payments[0].status = 'expired'
  assert.equal((await call('one', 'PATCH', { id: r.appointment.id }, { action: 'resend' })).status, 200)
  assert.ok(!sent[1].text.includes(r.payUrl!))
  assert.equal(tables.appointment_payments.length, 2)
})

// ── Messages and reminders ────────────────────────────────────────────────────

test('a message that did not leave is reported with its reason', async () => {
  const r = await book('+201111111111', slot(2))
  sendError = 'Session not connected'
  const c = await call('one', 'PATCH', { id: r.appointment.id }, { action: 'reschedule', starts_at: slot(3) })
  assert.equal(c.status, 200)
  assert.equal(c.body.notified.sent, false)
  assert.ok(c.body.notified.error)
})

test('a reminder that could not be sent is tried again; one that never can be is not', async () => {
  await book('+201111111111', slot(3))
  tables.appointment_settings[0].reminder_offsets_min = [10_000]
  appt().created_at = new Date(Date.now() - 20 * 24 * HOUR).toISOString()
  sendError = 'Session not connected'
  await C.runSchedulingJobs(client)
  assert.deepEqual(appt().reminders_sent, [])
  assert.ok(appt().reminder_retry_at && appt().reminder_error)
  sendError = null; sent.length = 0
  await C.runSchedulingJobs(client)
  assert.equal(sent.length, 0) // not before its time
  appt().reminder_retry_at = new Date(Date.now() - 1000).toISOString()
  await C.runSchedulingJobs(client)
  assert.equal(sent.length, 1)
  assert.deepEqual(appt().reminders_sent, [10_000])
  assert.equal(appt().reminder_error, null)
})

// ── WhatsApp answers ──────────────────────────────────────────────────────────

const ask = async (phone: string, times: string[]) => {
  tables.appointment_settings[0].reminder_offsets_min = [10_000]
  for (const t of times) await book(phone, t)
  for (const a of tables.appointments) a.created_at = new Date(Date.now() - 20 * 24 * HOUR).toISOString()
  await C.runSchedulingJobs(client)
  sent.length = 0
}

test('"1" confirms every appointment the reminders were about', async () => {
  await ask('201111111111', [slot(2), slot(3)])
  assert.equal(await reply('201111111111', '1'), true)
  assert.ok(tables.appointments.every(a => a.customer_confirmed_at))
  assert.equal(sent.length, 1)
  assert.match(sent[0].text, /•.*\n•/)
})

test('"3" with two appointments asks which one, and cancels only that one', async () => {
  await ask('201111111111', [slot(2), slot(3)])
  assert.equal(await reply('201111111111', '3'), true)
  assert.ok(tables.appointments.every(a => a.status === 'confirmed'))
  assert.equal(await reply('201111111111', '2'), true)
  assert.deepEqual(tables.appointments.map(a => a.status), ['confirmed', 'cancelled'])
  // The first one can still be answered.
  assert.equal(await reply('201111111111', 'cancel'), true)
  assert.deepEqual(tables.appointments.map(a => a.status), ['cancelled', 'cancelled'])
})

test('a number after another message of the business is not an answer to the reminder', async () => {
  await ask('201111111111', [slot(2)])
  tables.messages.push({ id: randomUUID(), user_id: OWNER, contact_id: tables.contacts[0].id, direction: 'outbound', meta: { source: 'campaign' }, created_at: new Date(Date.now() + 1000).toISOString() })
  assert.equal(await reply('201111111111', '3'), false)
  assert.equal(appt().status, 'confirmed')
  assert.equal(await reply('201111111111', 'cancel'), true) // the word is clear
  assert.equal(appt().status, 'cancelled')
})

test('customers cannot cancel on WhatsApp or by link what the settings no longer allow', async () => {
  await ask('201111111111', [slot(2)])
  tables.appointment_settings[0].cancel_notice_min = 30 * 24 * 60
  await reply('201111111111', 'cancel')
  assert.equal(appt().status, 'confirmed')
  const m = await call('manage', 'POST', { token: String(appt().manage_token) }, { action: 'cancel' }, false)
  assert.ok(m.status >= 400)
  assert.equal(appt().status, 'confirmed')
})

test('moving on WhatsApp: the staff member stays; the time moves', async () => {
  await ask('201111111111', [slot(2)])
  assert.equal(await reply('201111111111', '2'), true)
  assert.equal(await reply('201111111111', '3'), true) // a day
  assert.equal(await reply('201111111111', '1'), true) // a time
  assert.notEqual(appt().starts_at, slot(2))
  assert.equal(appt().staff_id, ANNA)
  assert.deepEqual(appt().reminders_sent, [])
})

test('booking menu: a tenth and later service is reachable', async () => {
  for (let i = 0; i < 14; i++) tables.appointment_services.push({ ...tables.appointment_services[0], id: randomUUID(), name: `Service ${i}`, sort_order: i + 1 })
  tables.contacts.push({ id: randomUUID(), user_id: OWNER, phone: '201111111111', name: 'Sara' })
  assert.equal(await reply('201111111111', 'book'), true)
  const first = sent.at(-1)!.text
  assert.equal(await reply('201111111111', '10'), true)
  const both = first + sent.at(-1)!.text
  for (const s of tables.appointment_services) assert.ok(both.includes(`${s.name} —`), String(s.name))
})

// ── Waitlist ──────────────────────────────────────────────────────────────────

test('waitlist: an offline number tries later, an unreachable person is skipped', async () => {
  const w = (phone: string): Row => ({ id: randomUUID(), user_id: OWNER, service_id: SERVICE, staff_id: null, customer_phone: phone, customer_name: 'W', status: 'waiting', preferred_date: null, offers_count: 0, offer_starts_at: null, offer_expires_at: null, created_at: `2026-01-0${phone[3]}T00:00:00Z` })
  tables.appointment_waitlist = [w('201222222222'), w('201333333333')]
  const free = { serviceId: SERVICE, staffId: ANNA, startsAt: slot(2) }
  sendError = 'Session not connected'
  assert.equal(await W.offerFreedSlot(client, await settings(), free), null)
  assert.deepEqual(tables.appointment_waitlist.map(x => [x.status, x.offers_count]), [['waiting', 0], ['waiting', 0]])
  assert.ok(tables.appointment_waitlist[0].offer_expires_at)
  sendError = null
  tables.appointment_waitlist[0].offer_expires_at = new Date(Date.now() - 1000).toISOString()
  await W.expireOffers(client, settings)
  assert.equal(tables.appointment_waitlist[0].status, 'offered')
  // Taken off the list: the time goes to the next one.
  await W.leaveWaitlist(client, await settings(), String(tables.appointment_waitlist[0].id))
  assert.deepEqual(tables.appointment_waitlist.map(x => x.status), ['removed', 'offered'])
  assert.equal(await W.acceptOffer(client, await settings(), String(tables.appointment_waitlist[1].id)), 'booked')
})

// ── Settings and staff ────────────────────────────────────────────────────────

test('overlapping hours are refused with the field, and nothing is changed', async () => {
  const r = await call('staff', 'PUT', { id: ANNA }, { working_hours: { mon: [{ start: '09:00', end: '12:00' }, { start: '11:00', end: '13:00' }] } })
  assert.equal(r.status, 400)
  assert.deepEqual(r.body.fields, ['working_hours'])
  assert.deepEqual(tables.appointment_staff[0].working_hours, day)
})

test('removing the only person of a service asks first and never opens it to everybody', async () => {
  tables.appointment_staff.push({ ...tables.appointment_staff[0], id: OMAR, name: 'Omar' })
  tables.appointment_service_staff = [{ service_id: SERVICE, staff_id: ANNA, user_id: OWNER }]
  const r = await call('staff', 'DELETE', { id: ANNA })
  assert.equal(r.status, 409)
  assert.deepEqual(r.body.services.map((s: Row) => s.name), ['Haircut'])
  assert.equal(tables.appointment_staff.length, 2)
  assert.equal((await call('staff', 'DELETE', { id: ANNA, replace_by: OMAR })).status, 200)
  assert.ok(tables.appointment_service_staff.some(x => x.staff_id === OMAR))
  assert.equal(tables.appointment_services[0].is_active, true)
})

test('settings: keywords with an Arabic comma, a made-up currency', async () => {
  assert.deepEqual((await call('settings', 'PUT', {}, { wa_keywords: ['حجز، موعد'] })).body.settings.wa_keywords, ['حجز', 'موعد'])
  assert.deepEqual((await call('settings', 'PUT', {}, { currency: 'ZZZ' })).body.fields, ['currency'])
})

// ── Events ────────────────────────────────────────────────────────────────────

const event = (more: Row = {}) => { tables.crm_events = [{ id: EVENT, user_id: OWNER, title: 'Workshop', slug: 'workshop', starts_at: slot(5), ends_at: null, venue: null, capacity: null, price: 0, currency: 'USD', registration_open: true, is_published: true, ...more }] }

test('a number that is registered gets no code on the public page', async () => {
  event()
  const first = await call('publicEvent', 'POST', { slug: 'workshop' }, { name: 'Sara', phone: '+201111111111' }, false)
  assert.equal(first.status, 201)
  assert.ok(first.body.code)
  const again = await call('publicEvent', 'POST', { slug: 'workshop' }, { name: 'Other', phone: '+20 111 111 1111' }, false)
  assert.deepEqual(again.body, { already: true, sent: true })
  assert.equal(tables.event_registrations.length, 1)
})

test('staff may add people when it is full or closed; the public may not', async () => {
  event({ capacity: 1, registration_open: false })
  assert.equal((await call('publicEvent', 'POST', { slug: 'workshop' }, { name: 'A', phone: '+201111111111' }, false)).status >= 400, true)
  assert.equal((await call('event', 'POST', { id: EVENT }, { action: 'add', name: 'A', phone: '+201111111111' })).status, 200)
  const full = await call('event', 'POST', { id: EVENT }, { action: 'add', name: 'B', phone: '+201222222222' })
  assert.deepEqual([full.status, full.body.code], [409, 'full'])
  const over = await call('event', 'POST', { id: EVENT }, { action: 'add', name: 'B', phone: '+201222222222', over: true })
  assert.equal(over.body.attendance.registered, 2)
})

test('a ticket paid just after it was released stands; one the business cancelled is a refund', async () => {
  event({ price: 30, capacity: 1 })
  const add = async (phone: string) => { const r = await E.registerForEvent(client, await settings(), tables.crm_events[0] as never, { name: 'P', phone }); assert.ok(r.ok, JSON.stringify(r)); return tables.event_registrations.at(-1)! }
  const a = await add('+201111111111')
  Object.assign(a, { status: 'cancelled', cancel_reason: 'unpaid' })
  await add('+201222222222')
  await S.markPaymentPaid(client, String(a.payment_id))
  assert.equal(a.status, 'registered')
  assert.deepEqual(codes(), ['events_over_capacity'])
  const b = tables.event_registrations[1]
  pay(b.payment_id)
  await call('event', 'POST', { id: EVENT }, { action: 'cancel', registration_id: b.id })
  assert.equal(b.status, 'cancelled')
  assert.ok(codes().includes('events_refund_due'))
  const view = await call('event', 'GET', { id: EVENT })
  assert.equal(view.body.registrations.find((x: Row) => x.id === b.id).refund_due, true)
  const done = await call('event', 'POST', { id: EVENT }, { action: 'refunded', registration_id: b.id })
  assert.equal(done.body.registrations.find((x: Row) => x.id === b.id).refund_due, false)
})

test('deleting an event closes its open payment pages and reports money that is already there', async () => {
  event({ price: 30 })
  for (const p of ['+201111111111', '+201222222222']) await E.registerForEvent(client, await settings(), tables.crm_events[0] as never, { name: 'P', phone: p })
  pay(tables.event_registrations[1].payment_id)
  const remove = tables.event_registrations
  const r = call('event', 'DELETE', { id: EVENT })
  // The database removes the registrations with their event.
  const timer = setInterval(() => { if (!tables.crm_events.length) { tables.event_registrations = []; clearInterval(timer) } }, 1)
  assert.equal((await r).status, 200)
  clearInterval(timer)
  assert.equal(stripe.get(String(tables.appointment_payments.find(p => p.id === remove[0].payment_id)!.external_id))!.status, 'expired')
  assert.deepEqual(codes(), ['appointments_payment_orphan'])
})

// ── Queue ─────────────────────────────────────────────────────────────────────

test('queue: a number that already waits is not handed to a stranger; one number is served at a time', async () => {
  const token = String(tables.queue_lines[0].token)
  const one = await call('publicQueue', 'POST', { token }, { name: 'A', phone: '+201111111111' }, false)
  assert.equal(one.status, 201)
  assert.equal(one.body.sent, true)
  Object.assign(tables.queue_tickets[0], { status: 'waiting', public_token: 'secret' }) // the columns' defaults
  const again = await call('publicQueue', 'POST', { token }, { name: 'X', phone: '+201111111111' }, false)
  assert.deepEqual(again.body, { already: true, sent: true })
  await call('publicQueue', 'POST', { token }, { name: 'B', phone: '+201222222222' }, false)
  const line = tables.queue_lines[0] as never
  for (const t of tables.queue_tickets) t.status = 'waiting'
  await Q.setTicketStatus(client, line, 'UTC', String(tables.queue_tickets[0].id), 'called', OWNER)
  await Q.setTicketStatus(client, line, 'UTC', String(tables.queue_tickets[1].id), 'called', OWNER)
  assert.deepEqual(tables.queue_tickets.map(t => t.status), ['done', 'called'])
  tables.queue_tickets[1].ticket_date = '2026-01-01'
  await Q.closeOldTickets(client)
  assert.equal(tables.queue_tickets[1].status, 'done')
})

test('a ticket message leaves out the line of a place nobody entered', async () => {
  const { waText } = await import('../../lib/appointments/messaging')
  const v = { event: 'Workshop', when: 'Mon 1 Mar, 18:00', link: 'https://x' }
  assert.equal(waText('en', 'event_ticket', { ...v, venue: '' }).includes('📍'), false)
  assert.match(waText('en', 'event_ticket', { ...v, venue: '' }), /18:00\n\nShow this/)
  assert.match(waText('ar', 'event_ticket', { ...v, venue: 'Hall 2' }), /📍 Hall 2\n/)
})
