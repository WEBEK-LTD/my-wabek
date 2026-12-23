// Field team against an in-memory database: rewards, address look-ups,
// registration page links with printed labels, card links, tablet messages.
import '../governance/next-stub.mjs'
import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { NextApiHandler } from 'next'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'

const OWNER = randomUUID(), OTHER = randomUUID(), NUMBER = randomUUID(), PAGE = randomUUID(), CARD = randomUUID()
const plan: Row = { id: 'pro', name: 'Pro', allow_warranties: true, allow_business_cards: true, max_business_cards: -1, allow_kiosk: true, allow_field_map: true, max_geocodes_month: 5, allow_team_challenges: true, allow_warranty_labels: true, max_warranty_serials_month: -1, allow_commerce: true, max_messages: -1, max_contacts: -1 }
const user = (id: string): Row => ({ id, email: `${id}@example.com`, role: 'user', is_active: true, sub_account_of: null, token_version: 0, plan_id: 'pro', name: 'Shop', language: 'en', timezone: 'UTC' })
const tables: Record<string, Row[]> = { plans: [plan] }
const down = new Set<string>()
let db: FakeDb, client: never, token: string, sendError: string | null = null
const realFetch = globalThis.fetch
const api: Record<string, NextApiHandler> = {}

before(async () => {
  db = await startFakeDb(tables, {
    or: true, down,
    rpc: { geocode_queue: () => tables.geo_locations.filter(g => g.status === 'pending' && (!g.retry_at || String(g.retry_at) <= new Date().toISOString())).slice(0, 2) },
  } as never)
  process.env.NEXT_PUBLIC_SUPABASE_URL = db.url
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test'
  process.env.JWT_SECRET = 'field-test-secret-0123456789abcdef'
  process.env.WA_WEB_SERVER_URL = 'http://wa.invalid'
  process.env.WA_WEB_SERVER_SECRET = 'wa-test'
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    if (String(url).startsWith(db.url)) return realFetch(url, init)
    return new Response(JSON.stringify(sendError ? { success: false, error: sendError } : { success: true, messageId: randomUUID() }), { status: sendError ? 503 : 200, headers: { 'Content-Type': 'application/json' } })
  }) as typeof fetch
  client = (await import('@supabase/supabase-js')).createClient(db.url, 'service-role-test') as never
  token = await (await import('../../lib/auth')).signToken({ userId: OWNER, email: 'o@example.com', role: 'user', tv: 0 } as never)
  api.page = (await import('../../pages/api/crm/warranties/pages/[id]')).default
  api.pages = (await import('../../pages/api/crm/warranties/pages/index')).default
  api.cards = (await import('../../pages/api/field/cards/index')).default
  api.register = (await import('../../pages/api/public/warranty/[slug]')).default
})
after(async () => { globalThis.fetch = realFetch; await db.close() })

beforeEach(() => {
  down.clear()
  sendError = null
  Object.assign(tables, {
    users: [user(OWNER), user(OTHER)], system_settings: [], user_subscriptions: [], team_members: [], notifications: [], messages: [], contacts: [], conversations: [],
    whatsapp_instances: [], crm_wa_links: [], business_cards: [], business_card_events: [], crm_attributions: [], branches: [], wa_message_templates: [],
    warranty_registration_pages: [{ id: PAGE, user_id: OWNER, slug: 'heater', old_slugs: [], title: 'Register', product_name: 'Heater', warranty_months: 12, ask_serial: true, is_active: true, registrations: 0 }],
    warranty_serials: [], warranties: [], team_challenges: [], challenge_rewards: [], member_badges: [], crm_tasks: [], field_settings: [], geo_locations: [], geocode_cache: [], field_usage: [],
    kiosk_devices: [], kiosk_submissions: [], commerce_products: [], commerce_settings: [], consent_log: [],
  })
})

async function call(name: string, method: string, query: Record<string, string> = {}, body: unknown = {}, bearer: string | null = token) {
  let status = 200, data: any
  const res = { status(c: number) { status = c; return res }, json(d: unknown) { data = d; return res }, setHeader() { return res }, getHeader() { return undefined }, end() { return res } }
  await api[name]({ method, body, query, headers: bearer ? { authorization: `Bearer ${bearer}` } : {}, cookies: {}, socket: {} } as never, res as never)
  return { status, body: data }
}

const challenge = (): Row => ({
  id: randomUUID(), user_id: OWNER, name: 'December', metric: 'tasks_done', mode: 'individual', starts_at: '2026-12-01T00:00:00Z', ends_at: '2026-12-10T00:00:00Z', target: null, currency: null,
  participants: [], teams: [], prizes: [{ rank: 1, text: 'Dinner' }], status: 'active', notify: false, results: null, computed_at: null, leader_key: null,
})

test('an ended challenge turns its prizes into rewards', async () => {
  const { runChallengeJobs } = await import('../../lib/field-team/challenges')
  tables.team_challenges = [challenge()]
  tables.crm_tasks = [{ id: randomUUID(), user_id: OWNER, status: 'done', completed_by: OWNER, assignee_id: null, completed_at: '2026-12-05T00:00:00Z' }]
  await runChallengeJobs(client, new Date('2026-12-11T00:00:00Z'))
  assert.deepEqual(tables.challenge_rewards.map(r => [r.member_id, r.rank, r.prize]), [[OWNER, 1, 'Dinner']])
  assert.equal(tables.notifications.filter(n => n.code === 'field_reward_pending').length, 1)
})

test('rewards that cannot be written: nobody is told, and the next run tries again', async () => {
  const { runChallengeJobs } = await import('../../lib/field-team/challenges')
  tables.team_challenges = [challenge()]
  tables.crm_tasks = [{ id: randomUUID(), user_id: OWNER, status: 'done', completed_by: OWNER, assignee_id: null, completed_at: '2026-12-05T00:00:00Z' }]
  down.add('challenge_rewards')
  assert.equal((await runChallengeJobs(client, new Date('2026-12-11T00:00:00Z'))).ended, 0)
  assert.equal(tables.team_challenges[0].status, 'active')
  assert.equal(tables.notifications.length, 0)
  down.clear()
  assert.equal((await runChallengeJobs(client, new Date('2026-12-11T00:01:00Z'))).ended, 1)
  assert.equal(tables.challenge_rewards.length, 1)
})

test('look-ups of an account that may not look up step aside for the others', async () => {
  const { runGeocodeSweep } = await import('../../lib/field-team/geo')
  const g = (user_id: string, address: string): Row => ({ id: randomUUID(), user_id, contact_id: randomUUID(), address, status: 'pending', attempts: 0, retry_at: null, lat: null, lng: null })
  tables.field_settings = [{ user_id: OWNER, geocoder: 'nominatim', auto_geocode: false }]
  tables.geo_locations = [g(OWNER, 'Street 1, Riyadh'), g(OWNER, 'Street 2, Riyadh'), g(OWNER, 'Street 3, Riyadh'), g(OTHER, 'Olaya Street, Riyadh')]
  const { queryKey } = await import('../../lib/field-team/core/geocode')
  const { createHash } = await import('node:crypto')
  tables.geocode_cache = [{ query_hash: createHash('sha256').update(queryKey('Olaya Street, Riyadh', null)).digest('hex'), lat: 24.7, lng: 46.7, found: true, provider: 'nominatim' }]
  assert.equal((await runGeocodeSweep(client, Date.now() + 60_000)).done, 0)
  assert.equal((await runGeocodeSweep(client, Date.now() + 60_000)).done, 1)
  assert.equal(tables.geo_locations.find(x => x.user_id === OTHER)?.lat, 24.7)
  // Turning look-ups on lets them go on at once.
  const { saveFieldSettings } = await import('../../lib/field-team/geo')
  await saveFieldSettings(client, OWNER, { auto_geocode: true })
  assert.ok(tables.geo_locations.filter(x => x.user_id === OWNER).every(x => x.retry_at === null))
})

test('a registration page keeps its old links, and nobody else can take them', async () => {
  const { loadRegistrationPage } = await import('../../lib/crm-support/warranties')
  assert.equal((await call('page', 'PATCH', { id: PAGE }, { slug: 'heater-2' })).status, 200)
  assert.equal((await call('page', 'PATCH', { id: PAGE }, { slug: 'heater-3' })).status, 200)
  assert.deepEqual(tables.warranty_registration_pages[0].old_slugs, ['heater', 'heater-2'])
  assert.equal((await loadRegistrationPage('heater'))?.id, PAGE)
  assert.equal((await call('pages', 'POST', {}, { slug: 'heater', title: 'T', product_name: 'P' })).body.code, 'slug_taken')
  // Back to an earlier link of its own.
  assert.equal((await call('page', 'PATCH', { id: PAGE }, { slug: 'heater' })).status, 200)
  assert.deepEqual(tables.warranty_registration_pages[0].old_slugs, ['heater-2', 'heater-3'])
})

test('a page with printed labels cannot be deleted', async () => {
  tables.warranty_serials = [{ id: randomUUID(), user_id: OWNER, page_id: PAGE, serial: 'AAAAAA', status: 'unused' }, { id: randomUUID(), user_id: OWNER, page_id: PAGE, serial: 'BBBBBB', status: 'void' }]
  const r = await call('page', 'DELETE', { id: PAGE })
  assert.deepEqual([r.status, r.body.code, r.body.labels], [409, 'has_labels', 1])
  tables.warranty_serials[0].status = 'void'
  assert.equal((await call('page', 'DELETE', { id: PAGE })).status, 200)
  assert.equal(tables.warranty_registration_pages.length, 0)
})

test('a card made before the number was connected gets its chat link', async () => {
  tables.business_cards = [{ id: CARD, user_id: OWNER, member_id: OWNER, slug: 'sara-ali', full_name: 'Sara Ali', wa_link_id: null, whatsapp: null, is_active: true, theme_color: '#12B5BE', socials: {}, created_at: '2026-12-01T00:00:00Z' }]
  assert.equal((await call('cards', 'GET')).body.cards[0].wa_code, null)
  tables.whatsapp_instances = [{ id: NUMBER, user_id: OWNER, phone_number: '966500000001', status: 'connected', instance_type: 'wa_web', created_at: '2026-12-02T00:00:00Z' }]
  const { loadPublicCard } = await import('../../lib/field-team/cards')
  assert.match(String((await loadPublicCard(client, 'sara-ali'))?.wa_url), /\/w\//)
  assert.ok((await call('cards', 'GET')).body.cards[0].wa_code)
  assert.equal(tables.crm_wa_links.length, 1)
})

test('a tablet message that is not sent: the customer gets a way on, the owner hears once', async () => {
  const { submitKiosk, deviceStats } = await import('../../lib/field-team/kiosk')
  const product = randomUUID()
  tables.whatsapp_instances = [{ id: NUMBER, user_id: OWNER, phone_number: '966500000001', status: 'connected', instance_type: 'wa_web', type: 'wa_web', created_at: '2026-12-02T00:00:00Z' }]
  tables.commerce_products = [{ id: product, user_id: OWNER, name: 'Oud', price: 120, currency: 'SAR', is_active: true, track_inventory: false, stock_qty: 0, sku: null }]
  const device = { id: randomUUID(), user_id: OWNER, name: 'Front desk', modes: ['catalog'], settings: {}, instance_id: null, queue_line_id: null } as never
  const go = (n: number) => submitKiosk(client, device, { client_id: `client-id-${n}-0123456789`, mode: 'catalog', payload: { phone: `+96650000001${n}`, consent: true, product_id: product } })
  sendError = 'number offline'
  const r = await go(1)
  assert.equal(r.result.message_sent, false)
  assert.equal(r.result.chat_url, 'https://wa.me/966500000001?text=Oud')
  await go(2)
  assert.equal(tables.notifications.filter(n => n.code === 'kiosk_message_failed').length, 1)
  sendError = null
  assert.equal((await go(3)).result.message_sent, true)
  const now = new Date().toISOString()
  tables.kiosk_submissions.forEach(s => { s.created_at = now })
  assert.equal((await deviceStats(client, OWNER, (device as { id: string }).id)).totals.catalog, 1)
})

test('staff who register sales one after another are not held to the limit of one visitor', async () => {
  const other = await (await import('../../lib/auth')).signToken({ userId: OTHER, email: 'x@example.com', role: 'user', tv: 0 } as never)
  const register = async (bearer: string | null, times: number) => {
    const out: number[] = []
    // Stops at the first missing field: only the limit matters here.
    for (let i = 0; i < times; i++) out.push((await call('register', 'POST', { slug: 'heater' }, {}, bearer)).status)
    return out
  }
  assert.deepEqual(new Set(await register(token, 25)), new Set([400]))
  // Visitors, and logins of another account, share the ten of their connection.
  assert.deepEqual([...await register(null, 6), ...await register(other, 5)], [...Array(10).fill(400), 429])
  assert.equal((await register(token, 1))[0], 400)
})
