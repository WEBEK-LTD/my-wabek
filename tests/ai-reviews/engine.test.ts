// AI quality reviews end to end against an in-memory PostgREST and a fake model:
// "review now", the hourly run, retries, limits and two runs at the same time.
import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'
import { reviewAll } from '../../components/settings/review-run'

const OWNER = randomUUID()
const SARA = randomUUID()
const HOUR = 3600_000

let db: FakeDb
let engine: typeof import('../../lib/ai-review-engine')
let clearSettingsCache: () => void
let pendingArgs: Row[] = []
let prompts: { system: string; user: string; body: Row }[] = []
/** Answers left before counting the waiting chats fails. */
let countsLeft = Infinity
/** What the model does next; the default scores every agent it is given. */
let model: ((user: string) => Response | Promise<Response>) | null = null

const tables: Record<string, Row[]> = { users: [], contacts: [], messages: [], ai_reviews: [], ai_review_items: [], system_settings: [] }

/** ai_review_pending() of migration 395, without the quiet-time and 24-hour rules. */
function pending(args: Row) {
  pendingArgs.push(args)
  const out: Row[] = []
  for (const c of tables.contacts) {
    if (args.p_owner && c.user_id !== args.p_owner) continue
    const mine = tables.ai_reviews.filter(r => r.contact_id === c.id)
    const done = mine.filter(r => r.status === 'completed')
    const reviewedTo = done.map(r => String(r.message_range_end)).sort().pop() || null
    const version = Math.max(0, ...done.map(r => Number(r.review_version)))
    const open = mine.find(r => r.status !== 'completed' && Number(r.review_version) > version)
    if (open && open.status !== 'failed') continue
    if (open && args.p_max_failures && Number(open.attempts) >= Number(args.p_max_failures)) continue
    const replies = tables.messages.filter(m => m.contact_id === c.id && m.direction === 'outbound' && (m.meta as Row)?.sent_by && (m.meta as Row).source === 'live_chat' && m.status !== 'failed' && (!reviewedTo || String(m.created_at) > reviewedTo)).map(m => String(m.created_at)).sort()
    if (!replies.length || (args.p_waiting_since && replies[0] >= String(args.p_waiting_since))) continue
    out.push({ owner_id: c.user_id, contact_id: c.id, first_reply_at: replies[0], last_reply_at: replies[replies.length - 1], reply_count: replies.length, reviewed_to: reviewedTo, next_version: open ? open.review_version : version + 1, retry_id: open?.id || null, attempts: open?.attempts || 0, calls_today: open && String(open.created_at) >= today() ? open.calls : 0, on_demand_today: open && String(open.created_at) >= today() ? open.calls_on_demand : 0 })
  }
  out.sort((a, b) => Number(!!a.retry_id) - Number(!!b.retry_id))
  return out.slice(0, Number(args.p_limit)).map(r => ({ ...r, total: out.length, untried: out.filter(x => !x.retry_id).length }))
}

function setting(key: string, value: string) {
  const row = tables.system_settings.find(s => s.key === key)
  if (row) row.value = JSON.stringify(value)
  else tables.system_settings.push({ key, value: JSON.stringify(value) })
  clearSettingsCache()
}
const today = () => new Date().toISOString().slice(0, 10)
const read = (key: string) => JSON.parse(String(tables.system_settings.find(s => s.key === key)?.value))

let clock = 0
function chat(...lines: [from: 'customer' | 'bot' | string, text: string, status?: string][]): string {
  const id = randomUUID()
  tables.contacts.push({ id, user_id: OWNER, name: 'Mona', phone: '201000000000' })
  say(id, ...lines)
  return id
}
function say(contactId: string, ...lines: [from: string, text: string, status?: string][]) {
  for (const [from, content, status] of lines) {
    clock += 60_000
    tables.messages.push({
      id: randomUUID(), user_id: OWNER, contact_id: contactId, type: 'text', content, status: status || 'sent',
      direction: from === 'customer' ? 'inbound' : 'outbound', meta: from === 'customer' ? null : from === 'bot' ? { source: 'chatbot' } : { source: 'live_chat', sent_by: from },
      created_at: new Date(clock).toISOString(),
    })
  }
}

const DONE = { status: 'ok', partial: 0, failed: 0, remaining: 0, untried: 0, running: 0 }
const OPEN = { status: 'processing', attempts: 1 }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const reply = (content: string) => json({ choices: [{ message: { content } }] })
const scoreAll = (user: string) => reply(JSON.stringify({
  overall_summary: 'Handled well', overall_score: 8,
  members: [...user.matchAll(/\(ID: ([0-9a-f-]+)\)/g)].map(m => ({ member_user_id: m[1], score_overall: 8, strengths: ['Fast'], issues: [] })),
}))

before(async () => {
  db = await startFakeDb(tables, { rpc: { ai_review_pending: pending }, unique: { ai_reviews: ['owner_id', 'contact_id', 'review_version'] } })
  process.env.NEXT_PUBLIC_SUPABASE_URL = db.url
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test'
  const realFetch = globalThis.fetch
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const address = String(url instanceof Request ? url.url : url)
    if (address.endsWith('/ai_review_pending') && countsLeft-- <= 0) return json({ message: 'canceling statement due to statement timeout' }, 500)
    if (!address.startsWith('https://api.deepseek.com')) return realFetch(url, init)
    const body = JSON.parse(String(init!.body))
    const [system, user] = body.messages.map((m: { content: string }) => m.content)
    prompts.push({ system, user, body })
    return (model || scoreAll)(user)
  }) as typeof fetch
  engine = await import('../../lib/ai-review-engine')
  ;({ clearSettingsCache } = await import('../../lib/settings'))
})
after(async () => { await db.close() })

beforeEach(() => {
  for (const t of Object.values(tables)) t.length = 0
  tables.users.push(
    { id: OWNER, name: 'Omar', email: 'omar@example.com', sub_account_of: null, language: 'ar' },
    { id: SARA, name: 'Sara', email: 'sara@example.com', sub_account_of: OWNER, language: 'en' },
  )
  setting('ai_reviews_enabled', 'true')
  setting('ai_deepseek_api_key', 'sk-test')
  clock = Date.now() - 48 * HOUR
  pendingArgs = []; prompts = []; model = null; countsLeft = Infinity
})

/** The button "Review new chats": the page and POST /api/ai/reviews/run. */
const press = (onBatch: () => unknown = () => {}) => reviewAll(async began => {
  const now = new Date(Date.now()).toISOString()
  return { ...await engine.reviewNow(OWNER, began), began: began || now }
}, onBatch)

test('review now: one question and one answer is reviewed, up to the last reply', async () => {
  const id = chat(['customer', 'How much?'], [SARA, 'It is 100'])
  assert.deepEqual(await engine.getReviewQueue(OWNER), { enabled: true, pending: 1, running: 0, quiet_hours: 2 })

  assert.deepEqual(await engine.reviewNow(OWNER), { ...DONE, reviewed: 1 })
  assert.equal(pendingArgs.at(-1)!.p_quiet_before, null, 'does not wait for the chat to go quiet')
  const [r] = tables.ai_reviews
  assert.equal(r.status, 'completed')
  assert.equal(r.review_version, 1)
  assert.equal(r.message_count, 2)
  assert.equal(r.message_range_end, tables.messages.at(-1)!.created_at)
  assert.equal(r.contact_id, id)
  const [item] = tables.ai_review_items
  assert.equal(item.member_user_id, SARA)
  assert.equal(item.messages_count, 1)
  assert.match(prompts[0].system, /in Arabic/)
  assert.deepEqual(prompts[0].body.thinking, { type: 'disabled' })
  assert.equal(read(`ai_usage_${today()}`), '1')
  assert.deepEqual(await engine.getReviewQueue(OWNER), { enabled: true, pending: 0, running: 0, quiet_hours: 2 })
})

test('a reply after the last review is reviewed next, with the earlier messages as context', async () => {
  const id = chat(['customer', 'How much?'], [SARA, 'It is 100'])
  await engine.reviewNow(OWNER)
  say(id, [SARA, 'Free delivery today'], ['bot', 'Automatic survey'])
  assert.deepEqual(await engine.reviewNow(OWNER), { ...DONE, reviewed: 1 })
  const second = tables.ai_reviews[1]
  assert.equal(second.review_version, 2)
  assert.equal(second.message_count, 2, 'the two new messages')
  assert.match(prompts[1].user, /\(earlier\) .*It is 100/)
  assert.match(prompts[1].user, /\n\[.*Free delivery today/)
})

test('what a click or a program sent is not reviewed, and not counted next to a real reply', async () => {
  const auto = chat(['customer', 'Where is my order?'], [SARA, 'Your order is on its way'])
  tables.messages.at(-1)!.meta = { source: 'commerce', sent_by: SARA }
  assert.deepEqual(await engine.reviewNow(OWNER), { ...DONE, reviewed: 0 })
  say(auto, [SARA, 'It arrives at 5'])
  assert.equal((await engine.reviewNow(OWNER)).reviewed, 1)
  assert.equal(tables.ai_review_items[0].messages_count, 1)
  assert.match(prompts[0].user, /Automatic message: Your order is on its way/)
})

test('failed sends are left out', async () => {
  chat(['customer', 'Hi'], [SARA, 'Never delivered', 'failed'], [SARA, 'Hello'])
  await engine.reviewNow(OWNER)
  assert.equal(tables.ai_review_items[0].messages_count, 1)
})

test('a chat longer than the limit is reviewed in parts, none is lost', async () => {
  setting('ai_max_messages', '6')
  chat(['customer', 'q'], ...Array.from({ length: 10 }, (_, i): [string, string] => [SARA, `reply ${i}`]))
  assert.deepEqual(await engine.reviewNow(OWNER), { ...DONE, reviewed: 0, partial: 1, remaining: 1, untried: 1 })
  assert.equal((await engine.reviewNow(OWNER)).partial, 1)
  assert.deepEqual(await engine.reviewNow(OWNER), { ...DONE, reviewed: 1 }, 'one chat, reviewed once all its replies are')
  assert.equal(tables.ai_review_items.reduce((a, i) => a + Number(i.messages_count), 0), 10)
  assert.equal(tables.ai_reviews.at(-1)!.message_range_end, tables.messages.at(-1)!.created_at)
})

test('an unusable answer fails, and the retry uses the same review', async () => {
  chat(['customer', 'Hi'], [SARA, 'Hello'])
  model = () => reply('sorry')
  assert.deepEqual(await engine.reviewNow(OWNER), { ...DONE, reviewed: 0, failed: 1, remaining: 1 })
  assert.equal(tables.ai_reviews[0].status, 'failed')
  assert.equal(tables.ai_reviews[0].attempts, 1)
  assert.ok(tables.ai_reviews[0].error)
  model = null
  assert.deepEqual(await engine.reviewNow(OWNER), { ...DONE, reviewed: 1 })
  assert.equal(tables.ai_reviews.length, 1)
  assert.equal(tables.ai_reviews[0].review_version, 1)
  assert.equal(tables.ai_reviews[0].attempts, 2)
  assert.equal(tables.ai_reviews[0].error, null)
  assert.equal(tables.ai_review_items.length, 1)
})

test('a provider outage is reported and does not count against the chat', async () => {
  chat(['customer', 'Hi'], [SARA, 'Hello'])
  model = () => json({ error: 'Insufficient Balance' }, 402)
  assert.deepEqual(await engine.reviewNow(OWNER), { ...DONE, status: 'provider_error', reviewed: 0, failed: 1, remaining: 1 })
  assert.equal(tables.ai_reviews[0].attempts, 0)
  assert.match(String(tables.ai_reviews[0].error), /402/)
})

test('two runs at the same time review a chat once', async () => {
  chat(['customer', 'Hi'], [SARA, 'Hello'])
  const [a, b] = await Promise.all([engine.reviewNow(OWNER), engine.reviewNow(OWNER)])
  assert.equal(a.reviewed + b.reviewed, 1)
  assert.equal(a.failed + b.failed, 0)
  assert.equal(tables.ai_reviews.length, 1)
  assert.equal(prompts.length, 1)
})

test('an interrupted review is released after five minutes', async () => {
  const id = chat(['customer', 'Hi'], [SARA, 'Hello'])
  const row = { id: randomUUID(), owner_id: OWNER, contact_id: id, review_version: 1, status: 'processing', attempts: 1, created_at: new Date(Date.now() - 60_000).toISOString() }
  tables.ai_reviews.push(row)
  assert.deepEqual(await engine.reviewNow(OWNER), { ...DONE, reviewed: 0, running: 1 }, 'still running elsewhere')
  assert.equal((await engine.getReviewQueue(OWNER))!.running, 1)
  row.created_at = new Date(Date.now() - 6 * 60_000).toISOString()
  assert.equal((await engine.reviewNow(OWNER)).reviewed, 1)
  assert.equal(tables.ai_reviews.length, 1)
})

test('no answer in time from several chats is the provider, from one chat it is that chat', async () => {
  for (let i = 0; i < 3; i++) chat(['customer', 'Hi'], [SARA, `Hello ${i}`])
  model = () => { throw new Error('Request timed out') }
  assert.deepEqual(await engine.reviewNow(OWNER), { ...DONE, status: 'provider_error', reviewed: 0, failed: 3, remaining: 3 })
  assert.deepEqual(tables.ai_reviews.map(r => [r.status, r.attempts, r.error]), Array(3).fill(['failed', 0, 'The AI service took too long']))

  model = user => { if (user.includes('Hello 1')) throw new Error('Request timed out'); return scoreAll(user) }
  assert.deepEqual(await engine.reviewNow(OWNER), { ...DONE, reviewed: 2, failed: 1, remaining: 1 })
  assert.equal(tables.ai_reviews.find(r => r.status === 'failed')!.attempts, 1)
})

test('chats that failed wait until the new ones are done', async () => {
  for (let i = 0; i < 4; i++) chat(['customer', 'Hi'], [SARA, `Hello ${i}`])
  model = user => (user.includes('Hello 0') ? reply('sorry') : scoreAll(user))
  assert.deepEqual(await engine.reviewNow(OWNER), { ...DONE, reviewed: 2, failed: 1, remaining: 2, untried: 1 })
  assert.deepEqual(await engine.reviewNow(OWNER), { ...DONE, reviewed: 1, remaining: 1 })
  assert.equal(prompts.length, 4)
})

test('the button: a chat that goes on meanwhile is reviewed once, its new replies in the next run', async t => {
  const busy = Array.from({ length: 4 }, (_, i) => chat(['customer', 'Hi'], [SARA, `Hello ${i}`]))
  for (let i = 0; i < 5; i++) chat(['customer', 'Hi'], [SARA, 'Bye'])
  clock = Date.now()
  let reviewed = 0
  const last = await press(() => { reviewed = tables.ai_reviews.length; for (const id of busy) say(id, [SARA, 'One more thing']) })
  assert.equal(reviewed, 9, 'every chat once')
  assert.deepEqual([last.remaining, last.untried], [0, 0])
  assert.equal((await engine.getReviewQueue(OWNER))!.pending, 4)
  const now = Date.now
  t.after(() => { Date.now = now })
  Date.now = () => now() + HOUR
  await press()
  assert.equal(prompts.length, 13)
})

test('the button goes on until every chat was tried', async () => {
  setting('ai_max_messages', '6')
  const long = chat(['customer', 'q'], ...Array.from({ length: 14 }, (_, i): [string, string] => [SARA, `long ${i}`]))
  model = () => reply('sorry')
  await press()
  assert.equal(prompts.length, 1, 'only a failed chat is left: not again and again')

  chat(['customer', 'Hi'], [SARA, 'fails once'])
  chat(['customer', 'Hi'], [SARA, 'Hello'])
  let failures = 1
  model = user => (user.includes('fails once') && failures-- > 0 ? reply('sorry') : scoreAll(user))
  const last = await press()
  assert.deepEqual([last.remaining, last.untried], [0, 0])
  assert.equal(tables.ai_reviews.filter(r => r.contact_id === long).at(-1)!.message_range_end, tables.messages.filter(m => m.contact_id === long).at(-1)!.created_at)
})

test('the button next to another run: all chats are reviewed, each once', async () => {
  for (let i = 0; i < 12; i++) chat(['customer', 'Hi'], [SARA, `Hello ${i}`])
  await Promise.all([press(), press()])
  assert.equal(tables.ai_reviews.filter(r => r.status === 'completed').length, 12)
  assert.equal(prompts.length, 12)
})

test('the reviews are reported when counting the rest fails', async () => {
  for (let i = 0; i < 5; i++) chat(['customer', 'Hi'], [SARA, 'Hello'])
  countsLeft = 1
  assert.deepEqual(await engine.reviewNow(OWNER), { ...DONE, reviewed: 3, remaining: 2, untried: 2 })
})

test('one account cannot use up the daily limit; retries count', async () => {
  setting('ai_daily_limit', '12') // 10 of them for one account
  for (let i = 0; i < 3; i++) chat(['customer', 'Hi'], [SARA, 'Hello'])
  const used = (owner: string, calls: number, on_demand = true) => ({ id: randomUUID(), owner_id: owner, contact_id: randomUUID(), review_version: 1, status: 'completed', calls, calls_on_demand: on_demand ? calls : 0, created_at: new Date().toISOString() })
  tables.ai_reviews.push(used(OWNER, 3), ...Array.from({ length: 5 }, () => used(OWNER, 1)))
  assert.equal((await engine.reviewNow(OWNER)).reviewed, 2, '8 used, 2 left')
  assert.deepEqual(await engine.reviewNow(OWNER), { ...DONE, status: 'limit', reviewed: 0, remaining: 1, untried: 1 })
  assert.equal(read(`ai_usage_${today()}`), '10')
  tables.ai_reviews.length = 0
  tables.ai_reviews.push(...Array.from({ length: 12 }, () => used(SARA, 1)))
  assert.equal((await engine.reviewNow(OWNER)).status, 'limit', 'the limit of the platform')
  tables.ai_reviews.length = 0
  tables.ai_reviews.push(...Array.from({ length: 11 }, () => used(OWNER, 1, false)))
  assert.equal((await engine.reviewNow(OWNER)).reviewed, 1, 'what the hourly run reviewed is not taken from the account')
})

test('a retry counts for whoever asked for it', async () => {
  setting('ai_daily_limit', '40') // 10 of them for one account
  for (let i = 0; i < 4; i++) chat(['customer', 'Hi'], [SARA, `Hello ${i}`])
  model = () => reply('sorry')
  for (let i = 0; i < 3; i++) { tables.system_settings = tables.system_settings.filter(s => s.key !== 'ai_review_last_run'); await engine.runScheduledReviews() }
  assert.deepEqual(tables.ai_reviews.map(r => [r.calls, r.calls_on_demand]), Array(4).fill([3, 0]))
  assert.equal(prompts.length, 12)
  model = null
  await press()
  assert.deepEqual(tables.ai_reviews.map(r => [r.status, r.calls, r.calls_on_demand]), Array(4).fill(['completed', 4, 1]))
  assert.equal(read(`ai_usage_${today()}`), '16')
})

test('a review that failed on earlier days counts only the calls of today', async () => {
  setting('ai_daily_limit', '12')
  const id = chat(['customer', 'Hi'], [SARA, 'Hello'])
  tables.ai_reviews.push({ id: randomUUID(), owner_id: OWNER, contact_id: id, review_version: 1, status: 'failed', attempts: 33, calls: 1, calls_on_demand: 0, created_at: new Date(Date.now() - 25 * HOUR).toISOString() })
  model = () => reply('sorry')
  assert.equal((await engine.reviewNow(OWNER)).failed, 1)
  assert.deepEqual([tables.ai_reviews[0].attempts, tables.ai_reviews[0].calls], [34, 1])
  assert.equal(read(`ai_usage_${today()}`), '1')
  assert.equal((await engine.reviewNow(OWNER)).failed, 1)
  assert.equal(read(`ai_usage_${today()}`), '2')
  chat(['customer', 'Hi'], [SARA, 'Hello'])
  model = null
  assert.equal((await engine.reviewNow(OWNER)).reviewed, 1)
})

test('daily limit and switched off', async () => {
  chat(['customer', 'Hi'], [SARA, 'Hello'])
  chat(['customer', 'Hi'], [SARA, 'Hello'])
  setting('ai_daily_limit', '1')
  assert.deepEqual(await engine.reviewNow(OWNER), { ...DONE, reviewed: 1, remaining: 1, untried: 1 })
  assert.deepEqual(await engine.reviewNow(OWNER), { ...DONE, status: 'limit', reviewed: 0, remaining: 1, untried: 1 })
  assert.equal(prompts.length, 1)
  setting('ai_reviews_enabled', 'false')
  assert.equal((await engine.reviewNow(OWNER)).status, 'disabled')
  assert.equal((await engine.getReviewQueue(OWNER))!.enabled, false)
})

test('hourly run: waits for the quiet period, reviews everything, tries a failing chat once', async () => {
  for (let i = 0; i < 7; i++) chat(['customer', `Hi ${i}`], [SARA, `Hello ${i}`])
  model = user => (user.includes('Hello 3') ? reply('sorry') : scoreAll(user))
  setting('ai_inactivity_hours', '3')
  assert.equal(await engine.runScheduledReviews(), 'ran')
  assert.equal(tables.ai_reviews.filter(r => r.status === 'completed').length, 6)
  assert.equal(tables.ai_reviews.find(r => r.status === 'failed')!.attempts, 1)
  assert.equal(prompts.length, 7)
  const args = pendingArgs[0]
  assert.equal(args.p_owner, null)
  assert.equal(args.p_max_failures, 3)
  assert.ok(Math.abs(Date.now() - 3 * HOUR - Date.parse(String(args.p_quiet_before))) < 5000)
})

test('hourly run: stops at the first provider error', async () => {
  for (let i = 0; i < 12; i++) chat(['customer', 'Hi'], [SARA, 'Hello'])
  model = () => json({}, 500)
  await engine.runScheduledReviews()
  assert.equal(prompts.length, 5, 'one batch')
})

test('hourly run: a chat reviewed in parts does not keep the others waiting', async () => {
  setting('ai_max_messages', '4')
  chat(['customer', 'Hi'], ...Array.from({ length: 40 }, (_, i): [string, string] => [SARA, `part ${i}`]))
  const others = Array.from({ length: 7 }, () => chat(['customer', 'Hi'], [SARA, 'Hello']))
  await engine.runScheduledReviews()
  assert.ok(others.every(id => tables.ai_reviews.some(r => r.contact_id === id && r.status === 'completed')))
  assert.equal(prompts.length, 8, 'each chat once')
})

test('hourly run: running out of time does not count against a chat', async t => {
  for (let i = 0; i < 6; i++) chat(['customer', 'Hi'], [SARA, `Hello ${i}`])
  const now = Date.now
  let late = 0
  t.after(() => { Date.now = now })
  Date.now = () => now() + late
  model = user => {
    if (user.includes('Hello 5')) throw new Error('Request timed out')
    late = 5000
    return scoreAll(user)
  }
  await engine.runScheduledReviews()
  assert.equal(prompts.length, 6)
  assert.equal(tables.ai_reviews.find(r => r.status === 'failed')!.attempts, 0)
})

test('hourly run: no new batch without time for one as slow as the last', async t => {
  for (let i = 0; i < 12; i++) chat(['customer', 'Hi'], [SARA, 'Hello'])
  const now = Date.now
  let late = 0
  t.after(() => { Date.now = now })
  Date.now = () => now() + late
  model = user => { late = 12_000; return scoreAll(user) }
  await engine.runScheduledReviews()
  assert.equal(prompts.length, 5)
})
