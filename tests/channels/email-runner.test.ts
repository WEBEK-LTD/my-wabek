// Sending an email campaign: checked before each round, stopped by a refusing
// provider and resumed by hand, patient with a busy one.
// Run: node scripts/run-ts-tests.mjs tests/channels/email-runner.test.ts
import '../governance/next-stub.mjs'
import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { NextApiHandler } from 'next'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'

const U = randomUUID()
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString()
const tables: Record<string, Row[]> = {
  plans: [{ id: 'pro', name: 'Pro', allow_email_marketing: true, max_messages: -1, max_email_sends_month: -1, max_email_campaigns: -1 }],
  users: [{ id: U, email: 'o@example.com', role: 'user', is_active: true, sub_account_of: null, token_version: 0, plan_id: 'pro' }],
  contacts: [], contact_segments: [], email_mkt_campaigns: [], email_mkt_recipients: [], email_mkt_suppressions: [], email_mkt_settings: [], email_mkt_events: [],
  email_mkt_single_sends: [], journey_events: [], system_settings: [], user_subscriptions: [], rate_limits: [], notifications: [],
}
const people = (n: number) => { tables.contacts.splice(0, 1e9, ...Array.from({ length: n }, (_, i) => ({ id: randomUUID(), user_id: U, name: `P${i} X`, email: `p${String(i).padStart(3, '0')}@example.com`, opted_out: false, is_blocked: false, tags: [], deleted_at: null, created_at: ago(1000 - i) }))) }
const campaign = (more: Row = {}): Row => {
  const c = {
    id: randomUUID(), user_id: U, name: 'C', subject: 'Hi {{first_name}}', preheader: null, from_name: null, language: 'en', blocks: [{ id: 'a', type: 'text', text: 'Hello', align: 'start' }],
    audience: { type: 'all' }, status: 'scheduled', scheduled_at: ago(1), started_at: null, completed_at: null, link_urls: [], total: 0, last_error: null, last_run_at: null, locked_until: null,
    enqueued_at: null, deleted_at: null, created_at: ago(5), updated_at: ago(5), ...more,
  }
  tables.email_mkt_campaigns.splice(0, 1e9, c)
  tables.email_mkt_recipients.splice(0)
  return c
}
const now = () => tables.email_mkt_campaigns[0]
const count = (status: string) => tables.email_mkt_recipients.filter(r => (r.status ?? 'queued') === status).length
const rpc = {
  email_mkt_sweep_cancelled: () => 0,
  email_mkt_claim_batch: ({ p_campaign, p_limit }: Row) => {
    const rows = tables.email_mkt_recipients.filter(r => r.campaign_id === p_campaign && (r.status ?? 'queued') === 'queued' && (!r.next_attempt_at || String(r.next_attempt_at) <= new Date().toISOString())).slice(0, Number(p_limit))
    for (const r of rows) { r.status = 'sending'; r.attempts = Number(r.attempts || 0) + 1 }
    return rows.map(r => ({ ...r }))
  },
}
let db: FakeDb, token = '', answer: (to: string, n: number) => number, mails: string[] = []
let run: typeof import('../../lib/email-marketing/runner').runEmailMarketing
let route: NextApiHandler, settingsRoute: NextApiHandler
const realFetch = globalThis.fetch
before(async () => {
  db = await startFakeDb(tables, { rpc, or: true, unique: { email_mkt_recipients: ['campaign_id', 'email'], email_mkt_settings: ['user_id'], email_mkt_suppressions: ['user_id', 'email'] } })
  Object.assign(process.env, { NEXT_PUBLIC_SUPABASE_URL: db.url, SUPABASE_SERVICE_ROLE_KEY: 'k', JWT_SECRET: 'x'.repeat(40), SECRETS_ENCRYPTION_KEY: 'y'.repeat(40), CAMPAIGN_SELF_CHAIN: '0' })
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    if (String(url).startsWith(db.url)) return realFetch(url, init)
    assert.match(String(url), /api\.sendgrid\.com/)
    const to = JSON.parse(String(init?.body)).personalizations[0].to[0].email as string
    const status = answer(to, mails.length + 1)
    if (status < 300) mails.push(to)
    return new Response(status < 300 ? null : '{}', { status, headers: { 'x-message-id': randomUUID() } })
  }) as typeof fetch
  const { sealConfig } = await import('../../lib/channels/email-transport')
  const { settingsAad } = await import('../../lib/email-marketing/server')
  tables.email_mkt_settings.push({
    user_id: U, company_name: 'Acme', physical_address: 'Street 1', brand_color: '#0b8a92', default_language: 'en', webhook_token: 't'.repeat(48), webhook_signing_key: 'old',
    provider_config: sealConfig({ provider: 'sendgrid', from_email: 'news@acme.example', from_name: null, reply_to: null, sendgrid: { api_key: 'SG.x' } } as never, settingsAad(U)),
  })
  run = (await import('../../lib/email-marketing/runner')).runEmailMarketing
  route = (await import('../../pages/api/email-marketing/campaigns/[id]/index')).default
  settingsRoute = (await import('../../pages/api/email-marketing/settings')).default
  token = await (await import('../../lib/auth')).signToken({ userId: U, email: 'o@example.com', role: 'user', tv: 0 } as never)
})
after(() => { globalThis.fetch = realFetch; return db.close() })
beforeEach(() => { mails = []; answer = () => 202; tables.email_mkt_suppressions.splice(0) })

async function call(handler: NextApiHandler, method: string, body: unknown = {}, query: Row = {}) {
  let status = 200, data: Row = {}
  const res = { status(s: number) { status = s; return res }, json(d: never) { data = d; return res }, setHeader() { return res }, getHeader() {}, end() { return res } }
  await handler({ method, body, query, headers: { authorization: `Bearer ${token}` }, cookies: {}, socket: {} } as never, res as never)
  return { status, data }
}

test('a campaign is stored, sent and closed in one run', async () => {
  people(25)
  campaign()
  const r = await run()
  assert.deepEqual([r.started, r.sent, r.completed, r.more], [1, 25, 1, false])
  assert.deepEqual([now().status, now().total, new Set(mails).size, now().locked_until], ['sent', 25, 25, null])
})

test('who unsubscribes or opts out while it is being sent gets nothing more', async () => {
  people(30)
  campaign()
  answer = (_to, n) => {
    if (n === 1) { tables.email_mkt_suppressions.push({ id: 's', user_id: U, email: 'p025@example.com', reason: 'unsubscribed' }); tables.contacts[26].opted_out = true }
    return 202
  }
  await run()
  assert.ok(!mails.includes('p025@example.com') && !mails.includes('p026@example.com'))
  assert.deepEqual([now().status, mails.length, count('skipped')], ['sent', 28, 2])
})

test('stopped by hand: the rest is not sent', async () => {
  people(40)
  campaign()
  answer = (_to, n) => { if (n === 3) now().status = 'cancelled'; return 202 }
  await run()
  assert.equal(now().status, 'cancelled')
  assert.ok(mails.length <= 10, String(mails.length))
})

test('refused login: the campaign stops with the reason, nobody is burnt, Resume sends the rest', async () => {
  people(30)
  const c = campaign()
  answer = (_to, n) => (n > 10 ? 401 : 202)
  await run()
  assert.deepEqual([now().status, now().last_error, count('sent'), count('queued'), count('failed')], ['failed', 'provider_auth', 10, 20, 0])
  assert.ok(tables.email_mkt_recipients.filter(r => r.status === 'queued').every(r => !r.attempts))
  answer = () => 202
  const r = await call(route, 'POST', { action: 'resume' }, { id: c.id })
  assert.equal(r.status, 200, JSON.stringify(r.data))
  await run()
  assert.deepEqual([now().status, now().last_error, count('sent'), mails.length], ['sent', null, 30, 30])
  assert.equal((await call(route, 'POST', { action: 'resume' }, { id: c.id })).data.code, 'not_resumable')
  assert.equal((await call(route, 'POST', { action: 'cancel' }, { id: c.id })).data.code, 'not_cancellable')
})

test('provider limit: waits with the reason and goes on by itself', async () => {
  people(20)
  campaign()
  answer = (_to, n) => (n > 5 ? 429 : 202)
  await run()
  assert.deepEqual([now().status, now().last_error, count('failed')], ['sending', 'provider_rate_limit', 0])
  assert.ok(Date.parse(String(now().locked_until)) > Date.now() + 10 * 60_000)
  answer = () => 202
  const before = mails.length
  await run()
  assert.equal(mails.length, before, 'not before the wait is over')
  now().locked_until = ago(1)
  await run()
  assert.deepEqual([now().status, now().last_error, count('sent')], ['sent', null, 20])
})

test('nobody to write to, a deleted segment and a campaign that reached nobody end as failed', async () => {
  people(0)
  campaign()
  await run()
  assert.deepEqual([now().status, now().last_error], ['failed', 'no_recipients'])
  people(2)
  campaign({ audience: { type: 'segment', segment_id: randomUUID() } })
  await run()
  assert.deepEqual([now().status, now().last_error], ['failed', 'segment_missing'])
  campaign()
  answer = () => 400
  await run()
  assert.deepEqual([now().status, now().last_error, count('failed')], ['failed', 'nothing_sent', 2])
})

test('unfinished links are kept in the draft and stop the sending; a started campaign is not edited', async () => {
  people(2)
  const c = campaign({ status: 'draft', scheduled_at: null })
  const bad = [{ id: 'b', type: 'button', label: 'Go', url: 'htp:/x', align: 'start', color: '#0b8a92' }]
  const saved = await call(route, 'PUT', { blocks: bad }, { id: c.id })
  assert.equal(saved.status, 200, JSON.stringify(saved.data))
  assert.equal((now().blocks as { url: string }[])[0].url, 'htp:/x')
  assert.equal((await call(route, 'POST', { action: 'send_now' }, { id: c.id })).data.code, 'invalid_links')
  assert.equal(now().status, 'draft')
  await call(route, 'PUT', { blocks: [{ ...bad[0], url: 'shop.example/a' }] }, { id: c.id })
  assert.equal((await call(route, 'POST', { action: 'send_now' }, { id: c.id })).status, 200)
  now().status = 'sending'
  assert.equal((await call(route, 'PUT', { name: 'x' }, { id: c.id })).data.code, 'not_editable')
})

test('settings: the sender identity alone, and the signing key of another provider', async () => {
  const s = () => tables.email_mkt_settings[0]
  assert.equal((await call(settingsRoute, 'PUT', { company_name: 'Acme 2', brand_color: 'ABC' })).status, 200)
  assert.deepEqual([s().company_name, s().brand_color, s().webhook_signing_key], ['Acme 2', '#aabbcc', 'old'])
  assert.equal((await call(settingsRoute, 'PUT', { brand_color: 'blue' })).data.field, 'brand_color')
  const r = await call(settingsRoute, 'PUT', { provider_config: { provider: 'mailgun', from_email: 'a@acme.example', mailgun: { api_key: 'k', domain: 'mg.acme.example', region: 'eu' } } })
  assert.equal(r.status, 200, JSON.stringify(r.data))
  assert.equal(s().webhook_signing_key, null)
  assert.equal(s().company_name, 'Acme 2')
})

test('unsubscribed people can come back, those who complained or were blocked cannot', async () => {
  const { resubscribe, suppress, unsubscribe } = await import('../../lib/email-marketing/server')
  const { supabaseAdmin } = await import('../../lib/supabase')
  const id = randomUUID()
  tables.email_mkt_recipients.splice(0, 1e9, { id, user_id: U, campaign_id: randomUUID(), email: 'z@example.com', status: 'sent', sent_at: ago(1) })
  const t = { k: 'u', r: id } as never
  await unsubscribe(t)
  const entry = () => tables.email_mkt_suppressions.find(x => x.email === 'z@example.com')
  assert.equal(entry()?.reason, 'unsubscribed')
  assert.equal(await resubscribe(t), 'ok')
  assert.equal(entry(), undefined)
  await unsubscribe(t)
  await suppress(supabaseAdmin(), U, 'z@example.com', 'complained')
  assert.equal(entry()?.reason, 'complained')
  assert.equal(await resubscribe(t), 'blocked')
})
