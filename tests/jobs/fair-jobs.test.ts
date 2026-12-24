// Background jobs serve every account: accounts take turns, what is skipped goes
// to the back of its queue, an outage loses nothing, and a repeated click sends
// nobody the same message twice.
import '../governance/next-stub.mjs'
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { NextApiHandler } from 'next'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'
import { takeTurns, timeShare } from '../../lib/take-turns'

const OWNER = randomUUID(), FREE = randomUUID(), NUMBER = randomUUID(), CLIENTS = [randomUUID(), randomUUID(), randomUUID()]
const DAY = 86_400_000
const ago = (ms: number) => new Date(Date.now() - ms).toISOString()
const user = (id: string, plan: string, phone: string | null = null) => ({ id, email: `${id}@example.com`, role: 'user', is_active: true, sub_account_of: null, token_version: 0, plan_id: plan, phone, name: 'N' })

const tables: Record<string, Row[]> = {
  plans: [
    { id: 'pro', name: 'Pro', allow_retention_policies: true, allow_review_requests: true, allow_email_marketing: true, allow_google_reviews: true, max_messages: -1, max_email_sends_month: -1 },
    { id: 'free', name: 'Free', allow_retention_policies: false, allow_google_reviews: false, max_messages: -1 },
  ],
  users: [user(OWNER, 'pro'), user(FREE, 'free'), ...CLIENTS.map((c, i) => user(c, 'free', `96650000000${i}`))],
  system_settings: [], user_subscriptions: [], notifications: [], contacts: [], messages: [], review_requests: [], crm_audit_events: [],
  growth_settings: [{ user_id: OWNER, settings: { reviews: { enabled: false, google_review_url: 'https://g.page/r/x/review', cooldown_days: 30 } } }],
  retention_policies: [], message_reactions: [],
  whatsapp_instances: [{ id: NUMBER, user_id: OWNER, instance_type: 'wa_web', type: 'wa_web', status: 'connected' }],
  reseller_campaigns: [], reseller_referrals: CLIENTS.map(c => ({ id: randomUUID(), reseller_id: OWNER, referred_user_id: c, status: 'active' })),
  email_mkt_campaigns: [], email_mkt_recipients: [],
  google_reviews: [], google_review_connections: [],
}

let db: FakeDb
let token: string
let whatsappDown = false
const sentTo: string[] = []
const routes: Record<string, NextApiHandler> = {}
const realFetch = globalThis.fetch

before(async () => {
  db = await startFakeDb(tables, { or: true })
  process.env.NEXT_PUBLIC_SUPABASE_URL = db.url
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test'
  process.env.JWT_SECRET = 'jobs-test-secret-0123456789abcdef'
  process.env.WA_WEB_SERVER_URL = 'http://wa.invalid'
  process.env.WA_WEB_SERVER_SECRET = 'wa-test'
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    if (String(url).startsWith(db.url)) return realFetch(url, init)
    if (whatsappDown) return new Response(JSON.stringify({ error: 'Instance not connected' }), { status: 400, headers: { 'Content-Type': 'application/json' } })
    sentTo.push(String(JSON.parse(String(init?.body)).to))
    return new Response(JSON.stringify({ success: true, messageId: randomUUID() }), { headers: { 'Content-Type': 'application/json' } })
  }) as typeof fetch
  token = await (await import('../../lib/auth')).signToken({ userId: OWNER, email: 'o@example.com', role: 'user', tv: 0 } as never)
  routes.ask = (await import('../../pages/api/growth/reviews')).default
  routes.mail = (await import('../../pages/api/email-marketing/campaigns/[id]/index')).default
  routes.reseller = (await import('../../pages/api/reseller/campaigns')).default
})
after(async () => { globalThis.fetch = realFetch; await db.close() })

async function call(handler: NextApiHandler, method: string, body: unknown = {}, query: Record<string, string> = {}) {
  let status = 200, data: Record<string, any> = {}
  const res = {
    status(s: number) { status = s; return res }, json(d: never) { data = d; return res }, setHeader() { return res }, getHeader() {}, end() { return res },
  }
  await handler({ method, body, query, headers: { authorization: `Bearer ${token}` }, cookies: {}, socket: {} } as never, res as never)
  return { status, data }
}

test('accounts take turns and share the time', () => {
  assert.deepEqual(takeTurns(['a1', 'a2', 'a3', 'b1', 'c1', 'b2'], x => x[0]), ['a1', 'b1', 'c1', 'a2', 'b2', 'a3'])
  assert.equal(timeShare(20_000, 4), 5000)
  assert.equal(timeShare(20_000, 60), 3000)
  assert.equal(timeShare(1000, 1), 1000)
})

test('deletion policies of accounts without the feature do not keep the others from running', async () => {
  db.tables.retention_policies = [
    ...Array.from({ length: 6 }, (_, i) => ({ id: `f${i}`, user_id: FREE, target: 'messages', days: 30, enabled: true, confirmed_at: ago(DAY), last_run_at: null, last_tried_at: ago(9 * DAY) })),
    { id: 'mine', user_id: OWNER, target: 'messages', days: 30, enabled: true, confirmed_at: ago(DAY), last_run_at: null, last_tried_at: ago(8 * DAY) },
  ]
  const { runRetention } = await import('../../lib/governance/retention')
  assert.equal((await runRetention(new Date(), 1)).policies, 1)
  const mine = db.tables.retention_policies.find(p => p.id === 'mine')!
  assert.ok(mine.last_run_at)
  assert.ok(db.tables.retention_policies.every(p => String(p.last_tried_at) > ago(DAY)))
})

test('asking 150 customers: all are stored, repeated and recently asked numbers are left out', async () => {
  const phones = Array.from({ length: 150 }, (_, i) => `9715000${String(i).padStart(5, '0')}`)
  db.tables.review_requests = [{ id: 'old', user_id: OWNER, phone: phones[0], status: 'rated', created_at: ago(5 * DAY) }]
  const first = await call(routes.ask, 'POST', { phones: [...phones, phones[1]], send_now: false })
  assert.equal(first.status, 200, JSON.stringify(first.data))
  assert.equal(first.data.scheduled, 149)
  assert.equal(first.data.waiting, 149)
  assert.equal(first.data.recent, 1)
  assert.equal((await call(routes.ask, 'POST', { phones, send_now: false })).data.scheduled, 0)
  assert.equal((await call(routes.ask, 'POST', { phones: Array.from({ length: 1001 }, (_, i) => String(20100000000 + i)) })).data.code, 'too_many_targets')
})

test('requests asked for by hand go out while the automatic ones are off', async () => {
  db.tables.review_requests = ['manual', 'purchase'].map((trigger, i) => ({
    id: trigger, user_id: OWNER, token: `TOKEN${i}`, phone: `97150000000${i}`, name: null, contact_id: null, language: 'en', trigger, status: 'scheduled', send_at: ago(1000), created_at: ago(1000),
  }))
  const { runGrowthJobs } = await import('../../lib/growth/runner')
  await runGrowthJobs()
  assert.deepEqual(db.tables.review_requests.map(r => r.status), ['sent', 'skipped'])
})

const campaign = (extra: Row = {}): Row => ({
  id: randomUUID(), reseller_id: OWNER, instance_id: NUMBER, message: 'Hi {{name}}', status: 'sending', target_count: 3, sent_count: 0, failed_count: 0, cursor: 0,
  delay_seconds: 30, target_user_ids: CLIENTS, locked_until: null, offline_since: null, error: null, created_at: ago(DAY), ...extra,
})

test('a reseller campaign keeps its pause between two batches', async () => {
  const c = campaign()
  db.tables.reseller_campaigns = [c]
  const { runResellerCampaign, runDueResellerCampaigns } = await import('../../lib/reseller-campaigns')
  await runResellerCampaign(String(c.id))
  assert.equal(c.cursor, 1)
  assert.ok(Date.parse(String(c.locked_until)) > Date.now() + 25_000)
  await runResellerCampaign(String(c.id)) // the open page asks again after 6 s
  assert.equal((await runDueResellerCampaigns()).processed, 0) // … and so does the cron
  assert.equal(c.cursor, 1)
})

test('a reseller campaign waits for its number, stops after a day and can be resumed', async () => {
  const c = campaign({ cursor: 1, sent_count: 1 })
  db.tables.reseller_campaigns = [c]
  db.tables.notifications = []
  const { runResellerCampaign } = await import('../../lib/reseller-campaigns')
  const inst = db.tables.whatsapp_instances[0]

  // The number drops while a message is on its way: that customer is not lost.
  whatsappDown = true
  await runResellerCampaign(String(c.id))
  assert.deepEqual([c.status, c.cursor, c.failed_count], ['sending', 1, 0])
  assert.ok(c.offline_since)
  whatsappDown = false

  inst.status = 'disconnected'
  c.locked_until = null
  await runResellerCampaign(String(c.id))
  assert.equal(c.status, 'sending')

  c.locked_until = null
  c.offline_since = ago(DAY + 1000)
  await runResellerCampaign(String(c.id))
  assert.equal(c.status, 'failed')
  assert.equal(db.tables.notifications.length, 1)

  const list = await call(routes.reseller, 'GET')
  assert.equal(list.data.campaigns[0].can_resume, true)
  assert.equal((await call(routes.reseller, 'POST', { action: 'resume', campaign_id: c.id })).data.code, 'instance_not_connected')
  inst.status = 'connected'
  assert.equal((await call(routes.reseller, 'POST', { action: 'resume', campaign_id: c.id })).status, 200)
  assert.deepEqual([c.status, c.cursor, c.sent_count, c.offline_since], ['sending', 2, 2, null])
})

test('deleting a sent e-mail campaign keeps its links, a draft is really deleted', async () => {
  const sent = randomUUID(), draft = randomUUID(), paused = randomUUID()
  db.tables.email_mkt_campaigns = [
    { id: sent, user_id: OWNER, name: 'S', status: 'sent', link_urls: ['https://shop.example/'], deleted_at: null },
    { id: draft, user_id: OWNER, name: 'D', status: 'draft', link_urls: [], deleted_at: null },
    { id: paused, user_id: OWNER, name: 'P', status: 'paused_limit', link_urls: [], deleted_at: null },
  ]
  db.tables.email_mkt_recipients = [{ id: 'r1', user_id: OWNER, campaign_id: paused, email: 'a@example.com', status: 'queued' }]
  for (const id of [sent, draft, paused]) {
    const r = await call(routes.mail, 'DELETE', {}, { id })
    assert.equal(r.status, 200, JSON.stringify(r.data))
    assert.equal((await call(routes.mail, 'GET', {}, { id })).status, 404)
  }
  assert.deepEqual(db.tables.email_mkt_campaigns.map(c => [c.name, c.status, !!c.deleted_at]), [['S', 'sent', true], ['P', 'cancelled', true]])
  assert.equal(db.tables.email_mkt_recipients[0].status, 'skipped')
})

test('Google reviews: everything since the last sync that worked is read, only recent ones alert', async () => {
  const google = await import('../../lib/google-reviews/google')
  const asked = { since: '' }
  const review = (id: string, days: number) => ({ reviewId: id, starRating: 'ONE', comment: 'bad', createTime: ago(days * DAY), updateTime: ago(days * DAY), reviewer: { displayName: 'R' } })
  Object.defineProperty(google, 'accessToken', { value: async () => 'token' })
  Object.defineProperty(google, 'fetchReviews', { value: async (_t: string, _p: string, since: string | null) => { asked.since = since || ''; return { pages: [[review('new', 2), review('old', 30)]], average: 3, total: 2, next: null } } })
  const c = {
    user_id: OWNER, refresh_token: 'x', account_name: 'accounts/1', location_name: 'locations/2', location_title: 'Shop', alerts_enabled: true, negative_threshold: 3, auto_ticket: false,
    initial_sync_done: true, last_pass_at: ago(DAY), last_synced_at: ago(60_000), last_success_at: ago(40 * DAY), last_sync_error: 'google_auth',
  }
  db.tables.google_review_connections = [c]
  db.tables.notifications = []
  const { syncAccount } = await import('../../lib/google-reviews/server')
  const { supabaseAdmin } = await import('../../lib/supabase')
  const r = await syncAccount(supabaseAdmin(), { ...c } as never)
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.ok(asked.since && asked.since < ago(40 * DAY))
  assert.equal(r.created, 2)
  assert.equal(db.tables.notifications.length, 1)
  assert.ok(c.last_success_at > ago(60_000))

  // The very first sync stores the history in one go, without alerts.
  db.tables.google_reviews = []
  db.tables.notifications = []
  const first = await syncAccount(supabaseAdmin(), { ...c, initial_sync_done: false } as never)
  assert.deepEqual([first.created, first.alerts, db.tables.google_reviews.length], [2, 0, 2])
})
