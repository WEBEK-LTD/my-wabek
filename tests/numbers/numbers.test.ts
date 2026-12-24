// WhatsApp numbers: what Meta says about a Cloud API number (lib/cloud-number.ts)
// and the connection states of a QR number (lib/wa-web-state.ts), with a
// stand-in for the database, for Meta and for the QR server.
import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'
import { numberState } from '../../lib/number-state'

const QR = '11111111-1111-4111-8111-111111111111'
const CLOUD = '22222222-2222-4222-8222-222222222222'
const PN = '555001', WABA = '777001', APP = '999001'
type Answer = { status?: number; body: unknown }

let db: FakeDb, server: Server, waWeb: typeof import('../../lib/wa-web-state'), cloud: typeof import('../../lib/cloud-number'), meta: typeof import('../../lib/meta-instance')
const tables: Record<string, Row[]> = {}
let graph: Record<string, Answer | ((body: any) => Answer)> = {}
let asked: string[] = []
let live: Record<string, unknown> = {}
let restored: unknown = null
let removed: string[] = []
const error = (code: number, message: string): Answer => ({ status: 400, body: { error: { code, message } } })
const phone = (status: string): Answer => ({ body: { id: PN, display_phone_number: '+20 100 000 0001', verified_name: 'Shop', status } })
const row = (id: string) => tables.whatsapp_instances.find(r => r.id === id)!
const codes = () => tables.notifications.map(n => (n.meta as Row | undefined)?.code || n.code || n.title)
const realFetch = globalThis.fetch

before(async () => {
  Object.assign(tables, { whatsapp_instances: [], notifications: [] })
  db = await startFakeDb(tables, { rpc: {
    remove_whatsapp_number: a => { removed.push(String(a.p_instance)); tables.whatsapp_instances.splice(tables.whatsapp_instances.findIndex(r => r.id === a.p_instance), 1); return { instance_type: 'wa_web' } },
    attach_removed_number: () => restored, move_number_history: () => 0, rate_limit_hit: () => 1 }, unique: { whatsapp_instances: ['phone_number_id'] }, or: true })
  server = createServer((q, r) => {
    asked.push(`${q.method} ${q.url}`)
    r.setHeader('content-type', 'application/json')
    if (q.url === '/instances') return void r.end(JSON.stringify(live))
    r.end(JSON.stringify((live as Row)[String(q.url)] || { success: true }))
  }).listen(0)
  await new Promise(ok => server.once('listening', ok))
  Object.assign(process.env, {
    NEXT_PUBLIC_SUPABASE_URL: db.url, SUPABASE_SERVICE_ROLE_KEY: 'service-role-test', JWT_SECRET: 'x', META_APP_ID: APP,
    WA_WEB_SERVER_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, WA_WEB_SERVER_SECRET: 's', NEXT_PUBLIC_APP_URL: 'https://app.test',
  })
  const answer = (method: string, url: string, body?: unknown): Answer => {
    const u = new URL(url)
    const key = `${method} ${u.pathname.replace(/^\/v[\d.]+/, '')}`
    asked.push(key)
    const a = graph[key]
    return typeof a === 'function' ? a(body) : a || error(1, 'busy')
  }
  globalThis.fetch = (async (u: any, i: any) => {
    const url = String(u?.url || u)
    if (!url.includes('graph.facebook')) return realFetch(u, i)
    const a = answer(i?.method || 'GET', url, i?.body && JSON.parse(i.body))
    return new Response(JSON.stringify(a.body), { status: a.status || 200, headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
  const axios = (await import('axios')).default
  axios.defaults.adapter = async c => {
    const a = answer((c.method || 'get').toUpperCase(), (c.baseURL || '') + c.url, c.data)
    const response = { data: a.body, status: a.status || 200, statusText: '', headers: {}, config: c } as any
    if ((a.status || 200) >= 400) throw Object.assign(new Error('refused'), { isAxiosError: true, response })
    return response
  }
  waWeb = await import('../../lib/wa-web-state')
  cloud = await import('../../lib/cloud-number')
  meta = await import('../../lib/meta-instance')
})
beforeEach(() => {
  for (const k of Object.keys(tables)) delete tables[k]
  Object.assign(tables, {
    users: [{ id: 'u1', plan_id: 'p', is_active: true }, { id: 'u2', plan_id: 'p', is_active: true }],
    plans: [{ id: 'p', name: 'P', max_instances: 1 }], notifications: [], system_settings: [], messages: [], rate_limits: [], team_members: [],
    whatsapp_instances: [
      { id: QR, user_id: 'u1', instance_type: 'wa_web', status: 'connected', phone_number: '201000000001', offline_since: null, lost_notified_at: null },
      { id: CLOUD, user_id: 'u1', instance_type: 'cloud_api', status: 'connected', phone_number: '+201000000002', phone_number_id: PN, waba_id: WABA, access_token: 't', created_at: '2026-01-01T00:00:00Z', webhook_error: null, registration_error: null, register_pin: null, meta_checked_at: null, lost_notified_at: null },
    ],
  })
  graph = {
    [`GET /${PN}`]: phone('CONNECTED'),
    [`GET /${WABA}/phone_numbers`]: { body: { data: [{ id: PN }] } },
    [`GET /${WABA}/subscribed_apps`]: { body: { data: [{ whatsapp_business_api_data: { id: APP } }] } },
    [`POST /${WABA}/subscribed_apps`]: { body: { success: true } },
  }
  asked = []; live = {}; restored = null; removed = []
})
after(async () => { globalThis.fetch = realFetch; server.close(); await db.close() })

test('state of a number: registered, waiting, reconnecting', () => {
  assert.equal(numberState({ status: 'connected', instance_type: 'cloud_api', meta_status: 'CONNECTED' }), 'connected')
  assert.equal(numberState({ status: 'connected', instance_type: 'cloud_api', meta_status: 'PENDING' }), 'unregistered')
  assert.equal(numberState({ status: 'connected', instance_type: 'cloud_api', meta_status: 'PENDING', has_register_pin: true }), 'activating')
  assert.equal(numberState({ status: 'disconnected', instance_type: 'wa_web', offline_since: 'x' }), 'reconnecting')
  assert.equal(numberState({ status: 'disconnected', instance_type: 'wa_web', offline_since: 'x', lost_notified_at: 'y' }), 'disconnected')
  assert.equal(numberState({ status: 'connected', instance_type: null }), 'connected')
})

test('QR: a short interruption is silent, a lost number is told once, and its return once', async () => {
  await waWeb.markWebOffline(QR)
  assert.equal(row(QR).status, 'disconnected')
  await waWeb.markWebConnected(QR, { phoneNumber: '201000000001' })
  assert.deepEqual([row(QR).status, row(QR).offline_since, codes()], ['connected', null, []])
  assert.equal(await waWeb.markWebLost(QR), true)
  assert.equal(await waWeb.markWebLost(QR), false)
  assert.deepEqual(codes(), ['number_disconnected'])
  assert.match(String(tables.notifications[0].link), new RegExp(`reconnect=${QR}`))
  await waWeb.markWebConnected(QR, { phoneNumber: '201000000001' })
  await waWeb.markWebConnected(QR, { phoneNumber: '201000000001' })
  assert.deepEqual(codes(), ['number_disconnected', 'number_connected'])
})

test('QR: codes nobody scans never cause a notice; the first link causes one', async () => {
  Object.assign(row(QR), { status: 'initializing', phone_number: 'pending' })
  tables.plans[0].max_instances = 2
  await waWeb.saveWebQr(QR, 'data:1')
  await waWeb.expireWebQr(QR)
  assert.equal(await waWeb.markWebLost(QR), false)
  assert.deepEqual([row(QR).status, row(QR).qr_code, codes()], ['disconnected', null, []])
  await Promise.all([waWeb.markWebConnected(QR, { phoneNumber: '201' }), waWeb.markWebConnected(QR, { phoneNumber: '201' })])
  assert.deepEqual(codes(), ['number_connected'])
})

const NEW = '33333333-3333-4333-8333-333333333333'
const scanned = (more: Row = {}) => tables.whatsapp_instances.push({ id: NEW, user_id: 'u1', instance_type: 'wa_web', status: 'qr_pending', phone_number: 'pending', offline_since: null, lost_notified_at: null, ...more })

test('QR: a phone that is connected already is not linked a second time', async () => {
  scanned()
  tables.plans[0].max_instances = 5
  row(QR).display_name = 'Shop'
  live = { [`/instance/${QR}/status`]: { connected: true } }
  assert.deepEqual(await waWeb.markWebConnected(NEW, { phoneNumber: '201000000001' }), { code: 'already_connected', name: 'Shop' })
  assert.deepEqual([row(NEW).status, row(NEW).phone_number, (row(NEW).link_refused as Row).code, codes()], ['disconnected', 'pending', 'already_connected', []])
  assert.ok(asked.includes(`DELETE /instance/${NEW}`))

  // In another account: refused without naming it. A new code clears the reason.
  row(NEW).user_id = 'u2'
  assert.deepEqual(await waWeb.markWebConnected(NEW, { phoneNumber: '201000000001' }), { code: 'connected_elsewhere' })
  await waWeb.saveWebQr(NEW, 'data:2')
  assert.equal(row(NEW).link_refused, null)
  // Offline there: the phone may move.
  row(QR).status = 'disconnected'
  assert.equal(await waWeb.markWebConnected(NEW, { phoneNumber: '201000000001' }), null)
  assert.deepEqual([row(NEW).status, row(NEW).phone_number], ['connected', '201000000001'])
})

test('QR: a new link of an offline number takes its place, also at the plan limit', async () => {
  scanned()
  Object.assign(row(QR), { status: 'disconnected', is_default: true })
  tables.team_member_instances = [{ id: 't1', member_user_id: 'm1', instance_id: QR }]
  restored = { removed_ids: [], conversations: 3, campaigns: 0, automations: 0, ai: false }
  assert.equal(await waWeb.markWebConnected(NEW, { phoneNumber: '201000000001' }), null)
  restored = null
  assert.deepEqual(removed, [QR])
  assert.deepEqual([row(NEW).status, row(NEW).is_default], ['connected', true])
  assert.ok(tables.team_member_instances.some(r => r.member_user_id === 'm1' && r.instance_id === NEW))
})

test('QR: codes do not count as numbers, a phone over the plan limit is not linked', async () => {
  const { checkInstanceCreateAllowed } = await import('../../lib/wa-smart-send')
  tables.whatsapp_instances = []
  scanned()
  assert.equal((await checkInstanceCreateAllowed('u1')).allowed, true)
  assert.equal(await waWeb.markWebConnected(NEW, { phoneNumber: '201000000009' }), null)
  assert.equal((await checkInstanceCreateAllowed('u1')).allowed, false)
  const second = '44444444-4444-4444-8444-444444444444'
  tables.whatsapp_instances.push({ ...row(NEW), id: second, status: 'qr_pending', phone_number: 'pending' })
  assert.deepEqual(await waWeb.markWebConnected(second, { phoneNumber: '201000000010' }), { code: 'plan_limit' })
})

test('QR: codes nobody scanned are removed after a day, except when the phone is being linked or has messages', async () => {
  const old = new Date(Date.now() - 2 * 86_400_000).toISOString(), ids = ['a', 'b', 'c', 'd'].map(x => `${x.repeat(8)}-2222-4222-8222-222222222222`)
  tables.whatsapp_instances = ids.map(id => ({ id, user_id: 'u1', instance_type: 'wa_web', status: 'disconnected', phone_number: 'pending', created_at: old }))
  tables.whatsapp_instances[3].created_at = new Date().toISOString()
  tables.messages = [{ id: 'x', instance_id: ids[1] }]
  live = { [`/instance/${ids[2]}/status`]: { connected: false, linked: true } }
  assert.equal(await waWeb.removeAbandonedLinks(), 1)
  assert.deepEqual(removed, [ids[0]])
})

test('Cloud: a member limited to some numbers gets the number they connect, and not one they may not use', async () => {
  tables.plans[0].max_instances = 5
  tables.team_members = [{ id: 'tm', owner_id: 'u1', user_id: 'm1', status: 'active', numbers_limited: true }]
  tables.team_member_instances = []
  graph['GET /555003'] = { body: { id: '555003', display_phone_number: '+20 100 000 0003', status: 'CONNECTED' } }
  const mine = await meta.saveMetaInstance({ userId: 'u1', actualUserId: 'm1', token: 't', phoneNumberId: '555003' }) as any
  assert.equal(mine.ok, true)
  assert.deepEqual(tables.team_member_instances.map(r => r.instance_id), [mine.instanceId])
  assert.equal((await meta.saveMetaInstance({ userId: 'u1', actualUserId: 'm1', token: 't', phoneNumberId: PN, wabaId: WABA }) as any).code, 'number_not_yours')
})

test('QR: the regular check corrects both directions and tells of a number offline for 5 minutes', async () => {
  const [A, B, C] = ['a', 'b', 'c'].map(x => `${x.repeat(8)}-1111-4111-8111-111111111111`)
  const web = (id: string, more: Row) => ({ id, user_id: 'u1', instance_type: 'wa_web', phone_number: '20100', offline_since: null, lost_notified_at: null, ...more })
  tables.whatsapp_instances = [
    web(QR, { status: 'disconnected' }), web(A, { status: 'connected' }), web(B, { status: 'connected' }),
    web(C, { status: 'disconnected', offline_since: new Date(Date.now() - 6 * 60_000).toISOString() }),
  ]
  live = { restoreDone: false, uptimeSeconds: 999, instances: [{ id: QR, connected: true, phoneNumber: '20100' }, { id: B, connected: false }, { id: C, connected: false }] }
  assert.equal((await waWeb.reconcileWAWebStatuses()).skipped, 'server_restoring_or_old_build')
  assert.deepEqual([row(QR).status, row(A).status], ['connected', 'connected'])
  live = { ...live, restoreDone: true }
  const r = await waWeb.reconcileWAWebStatuses()
  assert.deepEqual([r.offline, r.lost, row(A).status, row(B).status, numberState(row(B) as any), codes()], [1, 2, 'disconnected', 'disconnected', 'reconnecting', ['number_disconnected', 'number_disconnected']])
  assert.equal((await waWeb.reconcileWAWebStatuses()).lost, 0)
})

test('QR: Reconnect of a number the server already has connected saves it', async () => {
  Object.assign(row(QR), { status: 'disconnected' })
  live = { [`/instance/${QR}/qr`]: { connected: true, linked: true, phoneNumber: '201000000001' } }
  assert.equal((await waWeb.requestWebQr(QR, 'u1')).connected, true)
  assert.equal(row(QR).status, 'connected')
})

test('Cloud: swapped and foreign IDs are refused before anything is saved', async () => {
  tables.whatsapp_instances = []
  const save = (p: Row) => meta.saveMetaInstance({ userId: 'u1', token: 't', typed: true, phoneNumberId: PN, wabaId: WABA, ...p } as any)
  assert.equal(((await save({ wabaId: PN })) as any).code, 'same_ids')
  graph[`GET /${WABA}/phone_numbers`] = { body: { data: [{ id: '1' }] } }
  assert.equal(((await save({})) as any).code, 'number_not_in_waba')
  graph[`GET /${PN}`] = error(100, 'Tried accessing nonexisting field (display_phone_number)')
  assert.equal(((await save({})) as any).problem.code, 'wrong_phone_id')
  assert.equal(tables.whatsapp_instances.length, 0)
})

test('Cloud: a number that is not registered is registered with a PIN kept encrypted', async () => {
  tables.whatsapp_instances = []
  graph[`GET /${PN}`] = phone('PENDING')
  let pin = ''
  graph[`POST /${PN}/register`] = body => { pin = body.pin; graph[`GET /${PN}`] = phone('CONNECTED'); return { body: { success: true } } }
  const r = await meta.saveMetaInstance({ userId: 'u1', token: 't', phoneNumberId: PN, wabaId: WABA }) as any
  assert.equal(r.ok, true)
  assert.match(pin, /^\d{6}$/)
  assert.deepEqual([r.instance.status, r.instance.meta_status, r.registration, r.webhook], ['connected', 'CONNECTED', null, null])
  assert.ok(!String(r.instance.register_pin).includes(pin))
  assert.equal(cloud.readRegisterPin(r.instance), pin)
})

test('Cloud: a number with its own PIN waits for it, and Meta is not asked again without it', async () => {
  graph[`GET /${PN}`] = phone('PENDING')
  graph[`POST /${PN}/register`] = body => (body.pin === '123456' ? { body: { success: true } } : error(133005, 'Two step verification PIN mismatch'))
  assert.equal((await cloud.activateCloudNumber({ ...row(CLOUD) }))?.code, 'pin_mismatch')
  assert.equal(numberState(row(CLOUD) as any), 'unregistered')
  const before = asked.filter(a => a.includes('register')).length
  assert.equal((await cloud.activateCloudNumber({ ...row(CLOUD) }))?.code, 'pin_mismatch')
  assert.equal(asked.filter(a => a.includes('register')).length, before)
  assert.equal(await cloud.activateCloudNumber({ ...row(CLOUD) }, '123456'), null)
  assert.deepEqual([row(CLOUD).status, row(CLOUD).registration_error, cloud.readRegisterPin(row(CLOUD))], ['connected', null, '123456'])
})

test('Cloud: a token without permission leaves the number connected with a lasting reason, until messages arrive', async () => {
  for (const k of [`GET /${WABA}/phone_numbers`, `GET /${WABA}/subscribed_apps`, `POST /${WABA}/subscribed_apps`]) graph[k] = error(200, 'You do not have the necessary permissions')
  assert.equal((await cloud.checkWebhook({ ...row(CLOUD) }, { subscribe: true }))?.code, 'no_permission')
  assert.deepEqual([row(CLOUD).status, (row(CLOUD).webhook_error as Row).code], ['connected', 'no_permission'])
  graph = {} // Meta is busy: what is known stays
  assert.equal((await cloud.checkWebhook({ ...row(CLOUD) }))?.code, 'no_permission')
  graph[`GET /${WABA}/phone_numbers`] = graph[`GET /${WABA}/subscribed_apps`] = error(200, 'no')
  tables.messages.push({ id: 'm', user_id: 'u1', instance_id: CLOUD, direction: 'inbound', wa_message_id: 'w', created_at: new Date(Date.now() + 1000).toISOString() })
  assert.equal(await cloud.checkWebhook({ ...row(CLOUD) }), null)
  assert.equal(row(CLOUD).webhook_error, null)
})

test('Cloud: at the plan limit the same number can be connected again, a new one cannot', async () => {
  tables.whatsapp_instances = [row(CLOUD)]
  assert.equal((await meta.checkMetaSignupAllowed('u1')).allowed, true)
  const again = await meta.saveMetaInstance({ userId: 'u1', token: 't2', phoneNumberId: PN, wabaId: WABA }) as any
  assert.deepEqual([again.ok, again.reconnected, row(CLOUD).access_token, tables.whatsapp_instances.length], [true, true, 't2', 1])
  graph['GET /555002'] = { body: { id: '555002', status: 'CONNECTED' } }
  assert.equal((await meta.saveMetaInstance({ userId: 'u1', token: 't', phoneNumberId: '555002' }) as any).code, 'PLAN_LIMIT')
  assert.equal((await meta.saveMetaInstance({ userId: 'u2', token: 't', phoneNumberId: PN, wabaId: WABA }) as any).code, 'number_in_use')
})
