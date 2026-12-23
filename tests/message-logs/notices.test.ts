// The bell and its page, browser notifications, and the home figures of team
// members, through the API routes against the in-memory PostgREST.
import '../governance/next-stub.mjs'
import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { NextApiHandler } from 'next'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'

const OWNER = randomUUID(), LIMITED = randomUUID(), PLAIN = randomUUID(), ADMIN = randomUUID()
const A = randomUUID(), B = randomUUID(), CONTACT = randomUUID()
const today = new Date().toISOString()
const message = (instance_id: string, extra: Row = {}) => ({
  id: randomUUID(), user_id: OWNER, instance_id, contact_id: CONTACT, direction: 'outbound', type: 'text', content: 'x', status: 'sent', meta: {}, created_at: today, ...extra,
})
const tables: Record<string, Row[]> = {
  plans: [{ id: 'biz', name: 'Business', allow_analytics: true }],
  users: [
    { id: OWNER, plan_id: 'biz', sub_account_of: null }, { id: LIMITED, plan_id: null, sub_account_of: OWNER },
    { id: PLAIN, plan_id: null, sub_account_of: OWNER }, { id: ADMIN, plan_id: 'biz', sub_account_of: null, role: 'admin' },
  ].map(u => ({ role: 'user', is_active: true, token_version: 0, timezone: 'UTC', email: `${u.id.slice(0, 8)}@example.com`, ...u })),
  team_members: [
    { owner_id: OWNER, user_id: LIMITED, role: 'agent', numbers_limited: true, permissions: { preset: 'custom', areas: { inbox: 'edit', analytics: 'view', campaigns: 'view' } } },
    { owner_id: OWNER, user_id: PLAIN, role: 'agent', numbers_limited: false, permissions: { preset: 'custom', areas: { inbox: 'edit', analytics: 'none' } } },
  ].map(m => ({ id: randomUUID(), status: 'active', ...m })),
  team_member_instances: [{ id: randomUUID(), member_user_id: LIMITED, instance_id: A }],
  whatsapp_instances: [{ id: A, user_id: OWNER, status: 'connected', display_name: 'A' }, { id: B, user_id: OWNER, status: 'connected', display_name: 'B' }],
  messages: [message(A), message(B), message(B), message(B, { status: 'failed' })],
  contacts: [{ id: CONTACT, user_id: OWNER, phone: '201000000001', name: 'Mona', created_at: today }],
  campaigns: [
    { id: randomUUID(), user_id: OWNER, name: 'On A', status: 'completed', instance_id: A, created_at: today },
    { id: randomUUID(), user_id: OWNER, name: 'On B', status: 'completed', instance_id: B, created_at: today },
  ],
  conversation_assignments: [], otp_codes: [], chatbot_flows: [], automation_flows: [], tracked_links: [], link_clicks: [],
  notifications: [], push_subscriptions: [], system_settings: [], mobile_push_tokens: [], audit_logs: [], activity_logs: [],
  governance_member_scopes: [], governance_settings: [], governance_teams: [], governance_team_members: [], crm_branch_members: [],
}

let db: FakeDb
const tokens: Record<string, string> = {}
const routes: Record<string, NextApiHandler> = {}
let pushed: { endpoint: string; payload: Row }[] = []
let answers: Record<string, number> = {}

async function call(route: string, method: string, who: string, { query = {}, body }: { query?: Row; body?: Row } = {}) {
  const out = { status: 0, body: {} as Row }
  const res = { status(s: number) { out.status = s; return this }, json(b: Row) { out.body = b; return this }, setHeader() {}, getHeader() {}, end() {} }
  const req = { method, headers: { authorization: `Bearer ${tokens[who]}` }, cookies: {}, socket: {}, url: `/api/${route}`, query, body }
  await routes[route](req as never, res as never)
  return out as { status: number; body: any } // eslint-disable-line @typescript-eslint/no-explicit-any
}

before(async () => {
  db = await startFakeDb(tables, { or: true, unique: { push_subscriptions: ['endpoint'], system_settings: ['key'] } })
  process.env.NEXT_PUBLIC_SUPABASE_URL = db.url
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test'
  process.env.JWT_SECRET = 'notices-test-secret-0123456789abcdef'
  const { signToken } = await import('../../lib/auth')
  for (const u of tables.users) tokens[u.id as string] = await signToken({ userId: u.id, email: u.email, role: u.role, tv: 0 } as never)
  routes['notifications'] = (await import('../../pages/api/notifications')).default
  routes['push/subscribe'] = (await import('../../pages/api/push/subscribe')).default
  routes['push/send'] = (await import('../../pages/api/push/send')).default
  routes['push/count'] = (await import('../../pages/api/push/count')).default
  routes['push/keys'] = (await import('../../pages/api/push/keys')).default
  routes['seo/public'] = (await import('../../pages/api/seo/public')).default
  routes['dashboard/stats'] = (await import('../../pages/api/dashboard/stats')).default
  const webpush = (await import('web-push')).default
  Object.defineProperty(webpush, 'sendNotification', { value: async (sub: { endpoint: string }, payload: string) => {
    if (answers[sub.endpoint]) throw Object.assign(new Error('refused'), { statusCode: answers[sub.endpoint] })
    pushed.push({ endpoint: sub.endpoint, payload: JSON.parse(payload) })
  } })
})
after(() => db.close())
beforeEach(() => { tables.notifications.length = 0; tables.push_subscriptions.length = 0; tables.system_settings.length = 0; pushed = []; answers = {} })

test('every notice has a title and a text in all four languages', async () => {
  const { CODES, notificationText } = await import('../../lib/notification-text')
  const dict = (await import('../../locales/dashboard/notification-codes')).default as Record<string, Record<string, string>>
  for (const lang of ['en', 'ar', 'fr', 'tr']) for (const code of CODES) {
    assert.ok(dict[lang][`${code}_title`], `${lang} ${code}_title`)
    assert.ok(dict[lang][`${code}_body`], `${lang} ${code}_body`)
  }
  const n = { title: 'old', body: 'old', code: 'campaign_done', params: { name: 'Eid', sent: 9, failed: 1 } }
  assert.deepEqual(notificationText(n, 'ar'), { title: 'انتهت حملة «Eid»', body: 'أُرسلت: 9 · فشلت: 1' })
})

test('a new message is told to the owner and to the members of that number, with a link to the chat', async () => {
  const { notifyNewMessage, notifyCampaignComplete } = await import('../../lib/notifications')
  await notifyNewMessage(OWNER, 'Mona', 'Hello', B, CONTACT)
  assert.deepEqual(tables.notifications.map(n => n.user_id).sort(), [OWNER, PLAIN].sort()) // LIMITED works on A only
  assert.ok(tables.notifications.every(n => n.code === 'message_new' && n.link === `/dashboard/chat?contact=${CONTACT}`))
  tables.notifications.length = 0
  await notifyCampaignComplete(OWNER, 'Eid', 9, 0)
  assert.deepEqual(tables.notifications.map(n => n.user_id).sort(), [OWNER, LIMITED].sort()) // PLAIN has no campaigns
})

test('each tab asks the server; pages neither repeat nor skip rows written at the same moment', async () => {
  const at = '2026-12-20T10:00:00.123456+00:00'
  const add = (n: number, extra: Row) => { for (let i = 0; i < n; i++) tables.notifications.push({ id: randomUUID(), user_id: OWNER, title: 't', is_read: false, created_at: at, ...extra }) }
  add(30, { type: 'warning', link: '/dashboard/instances' })
  add(3, { type: 'success', link: '/dashboard/campaigns' })
  add(2, { type: 'message', link: '/dashboard/chat' })
  const campaigns = await call('notifications', 'GET', OWNER, { query: { type: 'campaign', limit: '20' } })
  assert.equal(campaigns.body.notifications.length, 3)
  assert.equal((await call('notifications', 'GET', OWNER, { query: { type: 'message' } })).body.notifications.length, 2)
  const seen: string[] = []
  let before: string | undefined
  do {
    const r = await call('notifications', 'GET', OWNER, { query: { limit: '10', ...(before ? { before } : {}) } })
    seen.push(...r.body.notifications.map((n: Row) => n.id)); before = r.body.next_before
  } while (before)
  assert.equal(seen.length, 35)
  assert.equal(new Set(seen).size, 35)
})

const sub = (n: number) => ({ endpoint: `https://push.example.com/${n}`, keys: { p256dh: 'k', auth: 'a' } })

test('one row per browser; turning one off leaves the others; a shared browser changes hands', async () => {
  for (const n of [1, 2]) assert.equal((await call('push/subscribe', 'POST', OWNER, { body: { subscription: sub(n) } })).status, 200)
  assert.equal(tables.push_subscriptions.length, 2)
  await call('push/subscribe', 'POST', PLAIN, { body: { subscription: sub(2) } })
  assert.deepEqual(tables.push_subscriptions.map(s => s.user_id), [OWNER, PLAIN])
  await call('push/subscribe', 'DELETE', PLAIN, { body: { endpoint: sub(1).endpoint } }) // not theirs
  assert.equal(tables.push_subscriptions.length, 2)
  await call('push/subscribe', 'DELETE', OWNER, { body: { endpoint: sub(1).endpoint } })
  assert.deepEqual(tables.push_subscriptions.map(s => s.endpoint), [sub(2).endpoint])
  assert.equal((await call('push/subscribe', 'POST', OWNER, { body: { subscription: { endpoint: 'http://x' } } })).body.code, 'invalid_input')
})

test('keys are made on the server, the switch decides, gone browsers are removed', async () => {
  const text = { title: 'Hi', body: 'There' }
  assert.deepEqual((await call('push/count', 'GET', ADMIN)).body, { count: 0, ready: false, enabled: false })
  assert.equal((await call('push/send', 'POST', ADMIN, { body: text })).body.code, 'push_not_set_up')
  assert.equal((await call('push/keys', 'POST', OWNER)).status, 403)
  const made = await call('push/keys', 'POST', ADMIN)
  assert.equal(made.status, 200)
  assert.equal(made.body.vapid_private, undefined)
  assert.equal((await call('push/count', 'GET', ADMIN)).body.ready, true)
  for (let i = 0; i < 230; i++) tables.push_subscriptions.push({ id: randomUUID(), user_id: randomUUID(), endpoint: sub(i).endpoint, subscription: JSON.stringify(sub(i)), updated_at: today })
  answers = { [sub(5).endpoint]: 410, [sub(6).endpoint]: 500 }
  const sent = await call('push/send', 'POST', ADMIN, { body: text })
  assert.deepEqual(sent.body, { sent: 228, failed: 1, removed: 1, next: null })
  assert.equal(new Set(pushed.map(p => p.endpoint)).size, 228)
  assert.equal(tables.push_subscriptions.length, 229)
  const saved = tables.system_settings.find(s => s.key === 'push_settings') as Row
  saved.value = { ...(saved.value as Row), enabled: false }
  assert.equal((await call('push/send', 'POST', ADMIN, { body: text })).body.code, 'push_off')
})

test('broken or half keys count as not set up', async () => {
  const { readPushSetup } = await import('../../lib/web-push-keys')
  assert.equal(readPushSetup({ vapid_public: 'BEl62iUYgUiv…', vapid_private: '••••', enabled: true }).keys, null)
  assert.deepEqual(readPushSetup('0'), { keys: null, enabled: false })
})

test('home figures: the owner sees all, a limited member their number, one without analytics counters only', async () => {
  const owner = (await call('dashboard/stats', 'GET', OWNER)).body
  assert.equal(owner.stats.sent_this_month, 4)
  assert.equal(owner.limited, false)
  const limited = (await call('dashboard/stats', 'GET', LIMITED)).body
  assert.equal(limited.limited, true)
  assert.equal(limited.stats.sent_this_month, 1)
  assert.equal(limited.stats.messages_used_this_month, 4) // the plan counts the account
  assert.deepEqual(limited.instances.map((i: Row) => i.id), [A])
  assert.deepEqual(limited.recent_campaigns.map((c: Row) => c.name), ['On A'])
  assert.equal(limited.daily_chart.reduce((n: number, d: Row) => n + Number(d.sent || 0), 0), 1)
  const plain = (await call('dashboard/stats', 'GET', PLAIN)).body
  assert.equal(plain.restricted, true)
  assert.deepEqual(plain.recent_campaigns, [])
})
