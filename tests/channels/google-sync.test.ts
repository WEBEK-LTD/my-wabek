// Google reviews: the import goes on over several calls, deleted reviews leave
// the list, a reply to a deleted review says so.
// Run: node scripts/run-ts-tests.mjs tests/channels/google-sync.test.ts
import '../governance/next-stub.mjs'
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { NextApiHandler } from 'next'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'

const U = randomUUID(), DAY = 86_400_000
const ago = (ms: number) => new Date(Date.now() - ms).toISOString()
const tables: Record<string, Row[]> = {
  plans: [{ id: 'pro', name: 'Pro', allow_google_reviews: true, max_messages: -1 }],
  users: [{ id: U, email: 'o@example.com', role: 'user', is_active: true, sub_account_of: null, token_version: 0, plan_id: 'pro' }],
  google_reviews: [], google_review_connections: [], google_review_templates: [], review_requests: [], notifications: [], system_settings: [], user_subscriptions: [], rate_limits: [], helpdesk_tickets: [],
}
let db: FakeDb, token = ''
let S: typeof import('../../lib/google-reviews/server'), admin: typeof import('../../lib/supabase')
let reply: NextApiHandler
// Google: a list of reviews, newest update first, 50 a page.
let onGoogle: Row[] = [], batches = 0, putStatus = 200, exists = true
const G = (id: string, days: number, star = 'FIVE') => ({ reviewId: id, starRating: star, comment: 'c', createTime: ago(days * DAY), updateTime: ago(days * DAY), reviewer: { displayName: 'R' } })
const conn = () => tables.google_review_connections[0] as Row & { last_success_at: string }
const start = (more: Row = {}) => { tables.google_review_connections.splice(0, 1e9, {
  user_id: U, refresh_token: 'x', account_name: 'accounts/1', location_name: 'locations/2', location_title: 'Shop', alerts_enabled: true, negative_threshold: 3, auto_ticket: false,
  initial_sync_done: false, last_synced_at: null, last_success_at: null, pass_started_at: null, pass_token: null, last_pass_at: null, last_sync_error: null, ...more,
}) }
const sync = () => S.syncAccount(admin.supabaseAdmin(), { ...conn() } as never)
const live = () => tables.google_reviews.filter(r => !r.deleted_at).map(r => r.review_id)

before(async () => {
  db = await startFakeDb(tables, { or: true, unique: { google_reviews: ['user_id', 'location_name', 'review_id'] } })
  Object.assign(process.env, { NEXT_PUBLIC_SUPABASE_URL: db.url, SUPABASE_SERVICE_ROLE_KEY: 'k', JWT_SECRET: 'x'.repeat(40), CAMPAIGN_SELF_CHAIN: '0' })
  const google = await import('../../lib/google-reviews/google')
  const { needMorePages } = await import('../../lib/google-reviews/core')
  const set = (name: string, value: unknown) => Object.defineProperty(google, name, { value })
  set('accessToken', async () => 'token')
  set('fetchReviews', async (_t: string, _p: string, since: string | null, max: number, _until: number, from = '') => {
    batches++
    if (from === 'gone') throw Object.assign(new Error('bad token'), { response: { status: 400, data: {} } })
    const pages: Row[][] = []
    let at = Number(from) || 0, next: string | null = null
    for (;;) {
      const page = onGoogle.slice(at, at + 50)
      pages.push(page); at += 50
      if (at >= onGoogle.length || !needMorePages(page as never, since, 0, 1)) break
      if (pages.length >= max) { next = String(at); break }
    }
    return { pages, average: 4.5, total: onGoogle.length, next }
  })
  set('putReply', async (_t: string, _p: string, _id: string, comment: string) => { if (putStatus !== 200) throw Object.assign(new Error('x'), { response: { status: putStatus, data: {} } }); return { comment, updateTime: null } })
  set('reviewExists', async () => exists)
  S = await import('../../lib/google-reviews/server')
  admin = await import('../../lib/supabase')
  reply = (await import('../../pages/api/google-reviews/reply')).default
  token = await (await import('../../lib/auth')).signToken({ userId: U, email: 'o@example.com', role: 'user', tv: 0 } as never)
})
after(() => db.close())

test('import: goes on where it stopped, over any number of reviews, without alerts', async () => {
  onGoogle = Array.from({ length: 620 }, (_, i) => G(`r${i}`, 1 + i / 10, i % 9 ? 'FIVE' : 'ONE'))
  start()
  // The time is over after the first pages.
  const real = Date.now
  batches = 0
  Date.now = () => real() + (batches > 1 ? 60_000 : 0)
  const first = await sync()
  Date.now = real
  assert.deepEqual([first.ok, first.more, conn().initial_sync_done, !!conn().pass_token], [true, true, false, true])
  const part = tables.google_reviews.length
  assert.ok(part > 0 && part < 620, String(part))
  let guard = 0
  while (!conn().initial_sync_done && guard++ < 10) assert.equal((await sync()).ok, true)
  assert.deepEqual([tables.google_reviews.length, conn().pass_token, conn().pass_started_at, tables.notifications.length], [620, null, null, 0])
  assert.ok(conn().last_pass_at && conn().last_success_at)
})

test('afterwards only new reviews are read and alert', async () => {
  onGoogle = [G('new', 0.01, 'ONE'), ...onGoogle]
  const r = await sync()
  assert.deepEqual([r.created, r.alerts, r.more], [1, 1, undefined])
  assert.ok(r.fetched <= 50)
})

test('the weekly pass finds what was deleted on Google; a review that comes back is shown again', async () => {
  const gone = onGoogle.splice(100, 5)
  const old = (r: Row) => { r.seen_at = ago(9 * DAY) }
  tables.google_reviews.forEach(old)
  await sync()
  assert.equal(live().length, 621, 'not before a complete pass')
  tables.google_reviews.forEach(old)
  conn().last_pass_at = ago(8 * DAY)
  assert.equal((await sync()).ok, true)
  assert.equal(live().length, 616)
  assert.ok(gone.every(g => !live().includes(g.reviewId as string)))
  onGoogle = [{ ...gone[0], updateTime: ago(0) }, ...onGoogle]
  await sync()
  assert.ok(live().includes(gone[0].reviewId as string))
})

test('an incomplete answer of Google deletes nothing; a page it no longer knows starts over', async () => {
  const n = live().length
  tables.google_reviews.forEach(r => { r.seen_at = ago(9 * DAY) })
  conn().last_pass_at = ago(8 * DAY)
  const all = onGoogle
  onGoogle = all.slice(0, 60)
  Object.defineProperty(onGoogle, 'length', { value: 60, writable: true })
  const google = await import('../../lib/google-reviews/google')
  const plain = google.fetchReviews
  Object.defineProperty(google, 'fetchReviews', { value: async (...a: Parameters<typeof plain>) => ({ ...await plain(...a), total: all.length }), configurable: true })
  await sync()
  assert.equal(live().length, n)
  onGoogle = all
  conn().pass_started_at = ago(1000); conn().pass_token = 'gone'
  assert.equal((await sync()).ok, false)
  assert.equal(conn().pass_token, null)
  assert.equal((await sync()).ok, true)
  assert.equal(conn().pass_started_at, null)
})

test('reply to a deleted review: said so and taken off the list; another refusal is not', async () => {
  const send = async (id: unknown) => {
    let status = 200, data: Row = {}
    const res = { status(s: number) { status = s; return res }, json(d: never) { data = d; return res }, setHeader() { return res }, getHeader() {}, end() { return res } }
    await reply({ method: 'POST', body: { id, comment: 'Thanks' }, query: {}, headers: { authorization: `Bearer ${token}` }, cookies: {}, socket: {} } as never, res as never)
    return [status, data.code]
  }
  const r = tables.google_reviews.find(x => !x.deleted_at)!
  r.id = randomUUID()
  putStatus = 500
  assert.deepEqual(await send(r.id), [502, 'google_error'])
  putStatus = 404; exists = true
  assert.deepEqual(await send(r.id), [502, 'google_error'])
  assert.ok(!r.deleted_at)
  exists = false
  assert.deepEqual(await send(r.id), [404, 'review_gone'])
  assert.ok(tables.google_reviews.find(x => x.id === r.id)!.deleted_at)
})
