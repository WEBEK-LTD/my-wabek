// Field team against an in-memory database: rewards, address look-ups,
// registration page links with printed labels, card links, tablet messages.
import '../governance/next-stub.mjs'
import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { NextApiHandler } from 'next'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'

const OWNER = randomUUID(), OTHER = randomUUID(), NUMBER = randomUUID(), PAGE = randomUUID(), CARD = randomUUID()
const plan: Row = { id: 'pro', name: 'Pro', allow_warranties: true, allow_business_cards: true, max_business_cards: -1, allow_kiosk: true, allow_field_map: true, max_geocodes_month: 5, allow_team_challenges: true, max_active_challenges: -1, allow_warranty_labels: true, max_warranty_serials_month: -1, allow_commerce: true, max_messages: -1, max_contacts: -1 }
const user = (id: string): Row => ({ id, email: `${id}@example.com`, role: 'user', is_active: true, sub_account_of: null, token_version: 0, plan_id: 'pro', name: 'Shop', language: 'en', timezone: 'UTC' })
const tables: Record<string, Row[]> = { plans: [plan] }
const down = new Set<string>()
let db: FakeDb, client: never, token: string, sendError: string | null = null
const realFetch = globalThis.fetch
const api: Record<string, NextApiHandler> = {}

before(async () => {
  db = await startFakeDb(tables, {
    or: true, down, unique: { kiosk_submissions: ['device_id', 'client_id'] },
    rpc: { business_card_stats: () => [], geocode_queue: () => tables.geo_locations.filter(g => (g.status === 'pending' || g.look_up) && (!g.retry_at || String(g.retry_at) <= new Date().toISOString())).slice(0, 2).map(g => ({ ...g, address: g.look_up || g.address, look_up_source: g.look_up ? g.look_up_source : null })) },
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
  api.locate = (await import('../../pages/api/field/map/locate')).default
  api.mapSettings = (await import('../../pages/api/field/map/settings')).default
  api.visit = (await import('../../pages/api/field/visits/[id]/index')).default
  api.challenges = (await import('../../pages/api/field/challenges/index')).default
  api.challenge = (await import('../../pages/api/field/challenges/[id]')).default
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
    kiosk_devices: [], kiosk_submissions: [], commerce_products: [], commerce_settings: [], consent_log: [], field_visits: [], rate_limits: [],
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
  tables.geocode_cache = [{ query_hash: createHash('sha256').update(`nominatim|${queryKey('Olaya Street, Riyadh', null)}`).digest('hex'), lat: 24.7, lng: 46.7, found: true, provider: 'nominatim' }]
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
  const { submitKiosk } = await import('../../lib/field-team/kiosk')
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
})

test('a tablet that asks again while the server still works on it', async () => {
  const { submitKiosk } = await import('../../lib/field-team/kiosk')
  const device = { id: randomUUID(), user_id: OWNER, name: 'Front desk', modes: ['feedback', 'loyalty'], settings: {}, instance_id: null, queue_line_id: null } as never
  const now = Date.parse('2026-12-20T10:00:00Z')
  const go = (at: number) => submitKiosk(client, device, { client_id: 'client-id-0123456789', mode: 'feedback', created_at: new Date(now).toISOString(), payload: { score: 4 } }, new Date(at))
  await go(now)
  const row = tables.kiosk_submissions[0]
  assert.deepEqual((await go(now)).result, { thanks: true })
  // The first request is still running, or stopped halfway.
  Object.assign(row, { result: { pending: true }, created_at: new Date(now).toISOString() })
  assert.deepEqual((await go(now + 20_000)).result, { pending: true })
  assert.deepEqual((await go(now + 100_000)).result, { thanks: true })
  Object.assign(row, { result: { pending: true, again: true }, created_at: new Date(now).toISOString() })
  assert.deepEqual((await go(now + 100_000)).result, { interrupted: true })
  assert.equal(tables.kiosk_submissions.length, 1)
})

test('a page that checks printed serials keeps asking for them', async () => {
  const { loadRegistrationPage } = await import('../../lib/crm-support/warranties')
  Object.assign(tables.warranty_registration_pages[0], { serial_mode: 'validated' })
  await call('page', 'PATCH', { id: PAGE }, { ask_serial: false })
  assert.equal(tables.warranty_registration_pages[0].ask_serial, true)
  Object.assign(tables.warranty_registration_pages[0], { serial_mode: 'free' })
  await call('page', 'PATCH', { id: PAGE }, { ask_serial: false })
  assert.equal((await loadRegistrationPage('heater'))?.ask_serial, false)
})

test('a card refuses a number without its country code', async () => {
  const r = await call('cards', 'POST', {}, { full_name: 'Sara', member_id: OWNER, phone: '0501234567' })
  assert.deepEqual([r.status, r.body.code], [400, 'invalid_phone'])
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

const cache = async (address: string, hit: { lat: number; lng: number } | null, provider = 'nominatim', created_at = new Date().toISOString()): Promise<Row> => {
  const { queryKey } = await import('../../lib/field-team/core/geocode')
  const { createHash } = await import('node:crypto')
  return { query_hash: createHash('sha256').update(`${provider}|${queryKey(address, null)}`).digest('hex'), lat: hit?.lat ?? null, lng: hit?.lng ?? null, found: !!hit, provider, created_at }
}

test('a pin stays until the new address has been found', async () => {
  const { runGeocodeSweep, setContactLocation } = await import('../../lib/field-team/geo')
  const C = randomUUID()
  tables.geo_locations = [{ id: randomUUID(), user_id: OWNER, contact_id: C, lat: 1, lng: 2, address: 'Old Street 1', source: 'order', status: 'ok', attempts: 0, look_up: null, look_up_source: null, retry_at: null }]
  tables.geocode_cache = [await cache('New Street 9, Riyadh', { lat: 24, lng: 46 }), await cache('Typo Street 9', null)]
  const row = () => tables.geo_locations[0]
  await setContactLocation(client, OWNER, C, { address: 'Typo Street 9', source: 'order' })
  assert.deepEqual([row().lat, row().status, row().look_up], [1, 'ok', 'Typo Street 9'])
  await runGeocodeSweep(client, Date.now() + 60_000)
  assert.deepEqual([row().lat, row().status, row().look_up, row().address], [1, 'ok', null, 'Old Street 1'])
  await setContactLocation(client, OWNER, C, { address: 'New Street 9, Riyadh', source: 'order' })
  await runGeocodeSweep(client, Date.now() + 60_000)
  assert.deepEqual([row().lat, row().address, row().source, row().look_up], [24, 'New Street 9, Riyadh', 'order', null])
  // Set by hand: an order address does not touch it.
  row().source = 'manual'
  await setContactLocation(client, OWNER, C, { address: 'Other Street 5', source: 'order' })
  assert.deepEqual([row().lat, row().look_up], [24, null])
})

test('placing a customer: half a point is refused, an unknown address keeps the pin', async () => {
  const C = randomUUID()
  tables.contacts = [{ id: C, user_id: OWNER, name: 'Ali', phone: '966500000001' }]
  tables.geocode_cache = [await cache('Nowhere Street 1', null)]
  assert.equal((await call('locate', 'POST', {}, { contact_id: C, lat: null, lng: 46 })).body.code, 'invalid_point')
  assert.equal((await call('locate', 'POST', {}, { contact_id: C, lat: null, lng: null })).body.code, 'invalid_address')
  assert.deepEqual((await call('locate', 'POST', {}, { contact_id: C, lat: '24,7136', lng: '46.67' })).body, { ok: true, status: 'ok', lat: 24.7136, lng: 46.67 })
  assert.deepEqual((await call('locate', 'POST', {}, { contact_id: C, address: 'Nowhere Street 1' })).body, { ok: false, status: 'not_found', kept: true })
  assert.deepEqual([tables.geo_locations.length, tables.geo_locations[0].lat, tables.geo_locations[0].status], [1, 24.7136, 'ok'])
})

test('map settings: a value that cannot be used is named, a key stays with its service', async () => {
  const put = (b: Row) => call('mapSettings', 'PUT', {}, b)
  assert.deepEqual([(await put({ start_lat: '24.7', start_lng: '' })).body.field, (await put({ checkin_radius_m: 10 })).body.code, (await put({ default_country: 'S' })).body.code], ['start_lat', 'invalid_radius', 'invalid_country'])
  assert.equal((await put({ geocoder: 'opencage' })).body.code, 'key_required')
  assert.equal(tables.field_settings.length, 0)
  const saved = (await put({ geocoder: 'opencage', geocoder_key: 'abcd1234efgh', start_lat: '24,7136', start_lng: '46,6753' })).body.settings
  assert.deepEqual([saved.has_key, saved.start_lat, saved.start_lng], [true, 24.7136, 46.6753])
  assert.equal((await put({ geocoder: 'locationiq' })).body.code, 'key_required')
  assert.equal((await put({ geocoder: 'nominatim' })).body.settings.has_key, false)
})

test('a finished visit opened again keeps its times in the notes', async () => {
  const V = randomUUID()
  const at = new Date(Date.now() - 3600_000).toISOString()
  tables.field_visits = [{ id: V, user_id: OWNER, contact_id: null, rep_id: OWNER, status: 'done', planned_date: '2026-12-20', route_position: 1, purpose: null, outcome: 'order', notes: 'Sold', checkin_at: at, checkin_lat: 1, checkin_lng: 2, checkin_accuracy_m: 5, checkout_at: at, checkout_lat: 1, checkout_lng: 2, photos: [], version: 3 }]
  const seen = (await call('visit', 'GET', { id: V })).body
  assert.deepEqual([seen.can_edit, seen.can_delete, seen.next_statuses], [true, true, ['planned', 'in_progress', 'done']])
  const r = (await call('visit', 'PATCH', { id: V }, { status: 'in_progress', base_version: 3 })).body.visit
  assert.deepEqual([r.status, r.checkin_at, r.checkout_at], ['in_progress', at, null])
  assert.match(r.notes, /^Sold\n\nEarlier check-in .+, check-out /)
  // Notes typed while someone else changed them: both stay.
  const n = (await call('visit', 'PATCH', { id: V }, { notes: 'Sold\nCall back', base: { notes: 'Sold' }, base_version: 3 })).body.visit
  assert.match(n.notes, /Earlier check-in/); assert.match(n.notes, /Call back/)
  const p = (await call('visit', 'PATCH', { id: V }, { status: 'planned' })).body.visit
  assert.deepEqual([p.status, p.checkin_at, p.checkin_lat], ['planned', null, null])
})

test('the start of a challenge is announced once, when it starts', async () => {
  const { runChallengeJobs } = await import('../../lib/field-team/challenges')
  const r = await call('challenges', 'POST', {}, { name: 'January', metric: 'visits', starts_at: '2027-01-10T00:00:00Z', ends_at: '2027-02-01T00:00:00Z' })
  assert.equal(r.status, 201)
  assert.equal(tables.notifications.length, 0)
  Object.assign(tables.team_challenges[0], { start_notified_at: null, job_tried_at: null, notify: true, participants: [], teams: [], prizes: [], leader_key: null })
  await runChallengeJobs(client, new Date('2027-01-09T00:00:00Z'))
  assert.equal(tables.notifications.length, 0)
  await runChallengeJobs(client, new Date('2027-01-10T00:01:00Z'))
  await runChallengeJobs(client, new Date('2027-01-10T00:02:00Z'))
  assert.deepEqual(tables.notifications.map(n => [n.code, n.body]), [['field_challenge_started', 'It runs until 31 January 2027. Open the leaderboard to see the prizes.']])
})

test('one challenge that cannot be computed does not hold up the others', async () => {
  const { runChallengeJobs } = await import('../../lib/field-team/challenges')
  tables.team_challenges = [{ ...challenge(), metric: 'response_time' }, challenge()] // no field_reply_times() here
  assert.equal((await runChallengeJobs(client, new Date('2026-12-11T00:00:00Z'))).ended, 1)
  assert.deepEqual(tables.team_challenges.map(c => c.status), ['active', 'ended'])
})

test('a challenge stopped by hand keeps its table', async () => {
  tables.team_challenges = [{ ...challenge(), starts_at: new Date(Date.now() - 86400_000).toISOString(), ends_at: new Date(Date.now() + 86400_000).toISOString() }]
  const task = () => ({ id: randomUUID(), user_id: OWNER, status: 'done', completed_by: OWNER, assignee_id: null, completed_at: new Date(Date.now() - 1000).toISOString() })
  tables.crm_tasks = [task()]
  const id = String(tables.team_challenges[0].id)
  assert.equal((await call('challenge', 'PATCH', { id }, { status: 'cancelled' })).body.challenge.status, 'cancelled')
  tables.crm_tasks.push(task())
  assert.equal((await call('challenge', 'GET', { id })).body.leaderboard.rows[0].score, 1)
  assert.equal((await call('challenges', 'POST', {}, { name: 'Sales', metric: 'revenue', currency: 'SR', starts_at: '2027-01-10T00:00:00Z', ends_at: '2027-02-01T00:00:00Z' })).body.field, 'currency')
  assert.equal((await call('challenges', 'POST', {}, { name: 'T', metric: 'visits', mode: 'team', teams: [{ name: 'A', members: [OWNER] }, { name: 'a', members: [] }], starts_at: '2027-01-10T00:00:00Z', ends_at: '2027-02-01T00:00:00Z' })).body.code, 'duplicate_team')
})
