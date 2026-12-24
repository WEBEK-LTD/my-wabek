// CRM contact rules: tags typed as text, field filters, timeline paging, company totals, typed numbers of a direct send.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { NextApiHandler, NextApiRequest, NextApiResponse } from 'next'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'
import { splitTags } from '../../lib/tags'
import { fieldFilterValue, normalizeFieldValue } from '../../lib/crm/core'
import { searchClause, totalPastEnd } from '../../lib/contacts-query'

const OWNER = randomUUID()
const tables: Record<string, Row[]> = {
  users: [{ id: OWNER, timezone: 'Africa/Cairo', country: 'EG' }], contacts: [], crm_companies: [], crm_deals: [], commerce_orders: [], crm_orders: [], helpdesk_tickets: [],
  crm_object_records: [], crm_object_types: [], sub_accounts: [], crm_field_definitions: [], whatsapp_instances: [], number_health_settings: [], messages: [], conversations: [],
}
let db: FakeDb
before(async () => {
  db = await startFakeDb(tables, { or: true })
  process.env.NEXT_PUBLIC_SUPABASE_URL = db.url
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test'
  process.env.JWT_SECRET = 'test-secret-test-secret-test-secret'
})
after(async () => { await db.close() })

test('typed tags: Latin and Arabic commas, no repeats, 100 characters each', () => {
  assert.deepEqual(splitTags(' vip, new\u060C القاهرة ,vip,,\n b2b'), ['vip', 'new', 'القاهرة', 'b2b'])
  assert.deepEqual([splitTags(''), splitTags(undefined), splitTags(' , \u060C ')], [[], [], []])
  assert.equal(splitTags('x'.repeat(130))[0].length, 100)
})

test('a phone is found in Arabic digits, words are not taken for numbers', () => {
  assert.match(String(searchClause('٠١٠٠ ١٢٣')), /phone\.ilike\.%100123%/)
  assert.match(String(searchClause('\u200e+20 100-123')), /phone\.ilike\.%20100123%/)
  assert.doesNotMatch(String(searchClause('Sara 5')), /phone\./)
})

test('a page after the last one knows the number of rows', () => {
  assert.equal(totalPastEnd({ code: 'PGRST103', details: 'An offset of 9000 was requested, but there are only 138 rows.' }), 138)
  assert.equal(totalPastEnd({ code: '42703', details: null }), null)
  assert.equal(totalPastEnd(null), null)
})

test('field values and filters are read the way people write them', () => {
  const amount = { type: 'currency' as const, options: [] }
  assert.deepEqual(normalizeFieldValue(amount, '١٬٢٥٠٫٥'), normalizeFieldValue(amount, '1,250.5'))
  const f = fieldFilterValue(amount, '1,250.5')
  assert.ok([f.value, ...f.also].includes('1250.5') && [f.value, ...f.also].includes('1250.50'), JSON.stringify(f))
  assert.deepEqual(fieldFilterValue({ type: 'text', options: [] }, 'Cairo'), { value: 'Cairo', also: [] })
  assert.deepEqual(fieldFilterValue({ type: 'number', options: [] }, 'many'), { value: 'many', also: [] }, 'a value the field cannot hold finds nothing instead of failing')
})

test('timeline pages skip nothing and repeat nothing', async () => {
  const { timelineCursor, timelinePage } = await import('../../lib/crm/timeline')
  assert.equal(timelineCursor('2026-01-02T10:00:00.123456+00:00'), '2026-01-02T10:00:00.123456Z')
  assert.equal(timelineCursor('2026-01-02T10:00:00.123456 00:00'), '2026-01-02T10:00:00.123456Z', 'a "+" that was not encoded')
  assert.deepEqual([timelineCursor('yesterday'), timelineCursor(null)], [null, null])

  // Two sources of five rows, read four at a time; several rows share a time.
  const at = (n: number) => `2026-01-0${n}T10:00:00.000001Z`
  const a = [9, 8, 7, 7, 3].map((n, i) => ({ id: `a${i}`, at: at(n) })), b = [8, 6, 5, 2, 1].map((n, i) => ({ id: `b${i}`, at: at(n) }))
  const seen: string[] = []
  let cursor: string | null = null
  for (let i = 0; i < 20; i++) {
    const read = [a, b].map(s => s.filter(e => !cursor || e.at <= cursor).slice(0, 4))
    const events = read.flat().sort((x, y) => y.at.localeCompare(x.at))
    const r: { page: Array<{ id: string }>; next: string | null } = timelinePage(events, read.filter(s => s.length === 4).map(s => s[3].at), 4)
    seen.push(...r.page.map(e => e.id))
    cursor = r.next
    if (!cursor) break
  }
  assert.deepEqual([...seen].sort(), [...a, ...b].map(e => e.id).sort())
})

test('company figures count everything once, one total per currency', async () => {
  const id = randomUUID(), at = (n: number) => new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString()
  tables.crm_companies.push({ id, user_id: OWNER, name: 'Acme', domain: null })
  const people = Array.from({ length: 450 }, (_, i) => ({ id: randomUUID(), user_id: OWNER, company_id: id, name: `P${String(i).padStart(3, '0')}`, phone: `20100${i}`, created_at: at(i) }))
  tables.contacts.push(...people)
  const deal = (more: Row) => tables.crm_deals.push({ id: randomUUID(), user_id: OWNER, status: 'open', company_id: null, created_at: at(tables.crm_deals.length), ...more })
  people.slice(0, 300).forEach(p => deal({ contact_id: p.id, value: 10, currency: 'EGP' }))
  deal({ contact_id: people[0].id, company_id: id, value: 5, currency: 'USD' }) // reached both ways
  deal({ contact_id: people[1].id, value: 7, currency: 'USD', status: 'won' })
  tables.commerce_orders.push({ id: randomUUID(), user_id: OWNER, contact_id: people[449].id, number: 1, total: 100, currency: 'USD', base_currency: 'EGP', exchange_rate: 0.02, status: 'new', created_at: at(1) })
  tables.crm_orders.push({ id: randomUUID(), user_id: OWNER, contact_id: people[2].id, order_number: '7', total: 40, currency: 'SAR', status: 'confirmed', created_at: at(2) })
  tables.helpdesk_tickets.push(...people.slice(0, 60).map((p, i) => ({ id: randomUUID(), user_id: OWNER, contact_id: p.id, number: i, subject: 'S', status: i < 20 ? 'closed' : 'open', priority: 'normal', created_at: at(i) })))

  const { company360 } = await import('../../lib/crm-companies/server')
  const { FULL_ACCESS } = await import('../../lib/governance/scope')
  const { supabaseAdmin } = await import('../../lib/supabase')
  const r = (await company360(supabaseAdmin(), OWNER, id, typeof FULL_ACCESS === 'function' ? (FULL_ACCESS as (o: string) => never)(OWNER) : FULL_ACCESS as never))!
  const by = (l: Array<{ currency: string; amount: number }>) => Object.fromEntries(l.map(x => [x.currency, x.amount]))
  assert.deepEqual([r.rollups.contacts, r.rollups.open_deals, r.rollups.won_deals, r.rollups.orders, r.rollups.tickets, r.rollups.open_tickets], [450, 301, 1, 2, 60, 40])
  assert.deepEqual(by(r.rollups.open_totals), { EGP: 3000, USD: 5 })
  assert.deepEqual(by(r.rollups.won_totals), { USD: 7 })
  assert.deepEqual(by(r.rollups.orders_totals), { EGP: 5000, SAR: 40 }, 'a shop order counts in the shop currency')
  assert.deepEqual([r.contacts.length, r.deals.length, r.tickets.length], [450, 200, 50])
})

test('a direct send takes the number as it is typed and refuses an impossible one', async () => {
  const sent: string[] = [], instance = randomUUID()
  tables.whatsapp_instances.push({ id: instance, user_id: OWNER, status: 'connected', instance_type: 'wa_web', type: 'wa_web', phone_number: '201000000001' })
  Object.defineProperty(await import('../../lib/auth'), 'requireMemberAccess', { value: async () => ({ userId: OWNER, actualUserId: OWNER }) })
  Object.defineProperty(await import('../../lib/wa-smart-send'), 'smartSendWAWeb', { value: async (o: { to: string; contactId: string }) => { sent.push(o.to); return { success: true, messageId: 'm', contactId: o.contactId } } })
  Object.defineProperty(await import('../../lib/outgoing-webhooks'), 'newContact', { value: async () => {} })
  const handler: NextApiHandler = (await import('../../pages/api/whatsapp/send')).default
  const send = async (to: string) => {
    const out = { status: 200, json: {} as Row }
    const res = { status(n: number) { out.status = n; return this }, json(d: Row) { out.json = d; return this }, setHeader() { return this }, getHeader() { return undefined }, end() { return this } }
    await handler({ method: 'POST', body: { instance_id: instance, to, type: 'text', text: 'hi' }, query: {}, headers: {}, cookies: {}, socket: {} } as unknown as NextApiRequest, res as unknown as NextApiResponse)
    return out
  }
  tables.contacts.push({ id: randomUUID(), user_id: OWNER, phone: '+201005550001', created_at: '2026-01-01T00:00:00Z' })
  const before = tables.contacts.length
  for (const to of ['+20 100 555 0001', '00201005550001', '٢٠١٠٠٥٥٥٠٠٠١', '01005550001']) assert.equal((await send(to)).status, 200, to)
  assert.deepEqual(sent, Array(4).fill('201005550001'))
  assert.equal(tables.contacts.length, before, 'the saved contact is found in the form it was stored')
  const bad = await send('9.66501E+11')
  assert.deepEqual([bad.status, bad.json.code], [400, 'invalid_phone'])
  assert.equal((await send('12345678901234@lid')).status, 200)
  assert.equal(sent[4], '12345678901234@lid')
})
