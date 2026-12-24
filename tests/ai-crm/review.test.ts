// A turn of the AI agent that waits for a person, what the agent may write on a
// customer, and the background jobs: node scripts/run-ts-tests.mjs tests/ai-crm
import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import type { NextApiRequest, NextApiResponse } from 'next'
import type { Row } from '../governance/fake-postgrest'
import { agent, CONTACT, NUMBER, sent, startStack, stopStack, tables, USER, whatsapp } from './stack'

const RUN = '77777777-7777-4777-8777-777777777777'
const ago = (ms: number) => new Date(Date.now() - ms).toISOString()
const HOUR = 3600_000
let token = ''

before(async () => {
  await startStack()
  token = await (await import('../../lib/auth')).signToken({ userId: USER, email: 'o@example.test', role: 'user', tv: 0 } as never)
})
after(stopStack)
beforeEach(() => {
  whatsapp.error = null
  sent.length = 0
  tables.plans[0].max_ai_replies = -1
  tables.ai_settings[0].replies_this_month = 0
  Object.assign(tables, {
    ai_agent_configs: [{ ...agent, review_mode: 'review' }], ai_field_suggestions: [], ai_jobs: [], ai_reply_scores: [], messages: [],
    crm_field_definitions: [{ id: 'f1', user_id: USER, key: 'budget', label: 'Budget', type: 'number', options: [] }, { id: 'f2', user_id: USER, key: 'city', label: 'City', type: 'select', options: ['Cairo', 'Giza'] }],
    contacts: [{ id: CONTACT, user_id: USER, phone: '201000000000', name: 'Customer', tags: [], variables: {} }],
    ai_agent_actions: [turn('reply', { language: 'ar' }, { reply_text: 'أهلا' }), turn('set_field', { type: 'set_field', field: 'budget', value: '٥٠٠٠' })],
  })
})
const turn = (kind: string, payload: Row, over: Row = {}): Row => ({ id: `${kind}-${over.run_id || RUN}`, run_id: RUN, user_id: USER, instance_id: NUMBER, contact_id: CONTACT, kind, status: 'pending_review', payload, reply_text: null, confidence: 0.9, inbound_excerpt: 'Hi', created_at: ago(60_000), ...over })

async function call(path: string, p: { method?: string; query?: Row; body?: Row }) {
  const handler = (await import(`../../pages/api/${path}`)).default
  const out: { status: number; body: any } = { status: 200, body: null } // eslint-disable-line @typescript-eslint/no-explicit-any
  const res = { status(s: number) { out.status = s; return res }, json(b: unknown) { out.body = b; return res }, end() { return res }, setHeader() { return res }, getHeader() { return undefined } }
  await handler({ method: p.method || 'POST', query: p.query || {}, body: p.body, headers: { authorization: `Bearer ${token}` }, cookies: {}, socket: { remoteAddress: '203.0.113.1' }, url: '/api/x' } as unknown as NextApiRequest, res as unknown as NextApiResponse)
  return out
}
const approve = (reply?: string) => call('ai-crm/actions/review', { body: { run_id: RUN, decision: 'approve', ...(reply ? { reply } : {}) } })
const statuses = () => tables.ai_agent_actions.map(a => `${a.kind}:${a.status}`).sort()

test('review: an approved turn is sent, counted once and its actions run', async () => {
  assert.deepEqual((await approve('أهلا بيك')).body, { ok: true, sent: true })
  assert.deepEqual(sent, ['أهلا بيك'])
  assert.equal(tables.ai_settings[0].replies_this_month, 1)
  assert.deepEqual(statuses(), ['reply:approved', 'set_field:done'])
  assert.deepEqual(tables.contacts[0].variables, { budget: '5000' })
  assert.equal((await approve()).status, 404, 'a second reviewer finds nothing')
})

test('review: what cannot be sent waits again with the edited text and the reason', async () => {
  whatsapp.error = 'disconnected'
  const r = await approve('Edited')
  assert.deepEqual([r.status, r.body.code, r.body.reason], [502, 'send_failed', 'disconnected'])
  assert.deepEqual(statuses(), ['reply:pending_review', 'set_field:pending_review'])
  const reply = tables.ai_agent_actions.find(a => a.kind === 'reply')!
  assert.deepEqual([reply.reply_text, reply.error, tables.ai_settings[0].replies_this_month], ['Edited', 'disconnected', 0])
  whatsapp.error = null
  assert.equal((await approve()).status, 200)
  assert.deepEqual(sent, ['Edited'])
})

test('review: the monthly reply limit and a number that is gone leave the turn waiting', async t => {
  Object.assign(tables.plans[0], { max_ai_replies: 5 })
  tables.ai_settings[0].replies_this_month = 5
  assert.deepEqual([(await approve()).body.code, ...statuses()], ['reply_limit', 'reply:pending_review', 'set_field:pending_review'])
  tables.plans[0].max_ai_replies = -1
  const numbers = tables.whatsapp_instances
  tables.whatsapp_instances = []
  t.after(() => { tables.whatsapp_instances = numbers })
  assert.deepEqual([(await approve()).body.code, ...statuses()], ['gone', 'reply:pending_review', 'set_field:pending_review'])
  assert.equal(sent.length, 0)
})

test('review: old turns leave the list and the count; count_only gives nothing else', async () => {
  const other = '88888888-8888-4888-8888-888888888888'
  tables.ai_agent_actions.push(turn('reply', {}, { run_id: other, created_at: ago(25 * HOUR) }))
  assert.deepEqual((await call('ai-crm/actions/index', { method: 'GET', query: { count_only: '1' } })).body, { pending_reviews: 1 })
  const list = (await call('ai-crm/actions/index', { method: 'GET', query: { status: 'pending_review' } })).body
  assert.deepEqual(new Set(list.actions.map((a: Row) => a.run_id)), new Set([RUN]))
})

test('activity: rows of one turn that share their time are all found page by page', async () => {
  const at = '2026-03-01T10:00:00.123456+00:00'
  tables.ai_agent_actions = Array.from({ length: 7 }, (_, i) => turn('blocked', {}, { id: `0000000${i}-0000-4000-8000-000000000000`, status: 'skipped', created_at: at }))
  const seen: string[] = []
  let next: Row = {}
  for (let i = 0; i < 4; i++) {
    const { actions } = (await call('ai-crm/actions/index', { method: 'GET', query: { limit: '3', ...next } })).body
    seen.push(...actions.map((a: Row) => String(a.id)))
    const last = actions[actions.length - 1]
    if (!last) break
    next = { before: last.created_at, before_id: last.id }
  }
  assert.equal(new Set(seen).size, 7)
  assert.equal(seen.length, 7)
})

test('fields: a value must fit, what the team entered becomes a suggestion, a dismissed value does not come back', async () => {
  const { executeAction } = await import('../../lib/ai-crm/agent-tools')
  const ctx = { ownerId: USER, instanceId: NUMBER, contactId: CONTACT, phone: '201000000000', name: null, lang: null, pipelineId: null, actorId: null }
  const set = (field: string, value: string) => executeAction(ctx, { type: 'set_field', field, value })
  assert.equal((await set('budget', 'around 5k maybe')).error, 'invalid_value')
  assert.equal((await set('city', 'Oslo')).error, 'invalid_value')
  tables.contacts[0].variables = { budget: '5000' }
  assert.deepEqual((await set('budget', '7000')).result, { field: 'budget', value: '7000', suggested: true, previous: '5000' })
  assert.deepEqual(tables.contacts[0].variables, { budget: '5000' })
  assert.deepEqual(tables.ai_field_suggestions.map(s => [s.value, s.status, s.source]), [['7000', 'pending', 'agent']])
  tables.ai_field_suggestions[0].status = 'rejected'
  assert.equal((await set('budget', '7000')).result.suggested, false)
  assert.equal(tables.ai_field_suggestions.length, 1)
})

test('jobs: a run that was cut off is tried again three times, then failed; a queued score keeps its time', async () => {
  const { runAiJobs, enqueueJob } = await import('../../lib/ai-crm/jobs')
  const { supabaseAdmin } = await import('../../lib/supabase')
  const job = (id: string, attempts: number, at: string): Row => ({ id, user_id: USER, kind: 'score_reply', dedupe_key: id, payload: { message_id: 'x' }, status: 'running', attempts, run_at: at, updated_at: at })
  tables.ai_jobs = [job('a', 3, ago(HOUR)), job('b', 1, ago(HOUR)), job('c', 1, ago(60_000))]
  await runAiJobs({ budgetMs: 0 })
  assert.deepEqual(tables.ai_jobs.map(j => j.status), ['failed', 'pending', 'running'])
  assert.equal(tables.ai_jobs[0].last_error, 'timed_out')

  const { unscoredReplies } = await import('../../lib/ai-crm/coaching')
  tables.messages = ['m1', 'm2'].map(id => ({ id, user_id: USER, direction: 'outbound', meta: { source: 'live_chat' }, 'meta->>source': 'live_chat', created_at: ago(60_000) }))
  await enqueueJob(supabaseAdmin(), { userId: USER, kind: 'score_reply', dedupeKey: 'score:m1', payload: { message_id: 'm1' }, keepTime: true })
  tables.ai_jobs.find(j => j.dedupe_key === 'score:m1')!.status = 'skipped'
  assert.deepEqual(await unscoredReplies(supabaseAdmin(), USER, 3, 10), ['m2'], 'nothing to score in m1: not asked again every minute')
})
