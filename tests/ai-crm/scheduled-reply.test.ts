// AI replies handed to the every-minute job runner: node scripts/run-ts-tests.mjs tests/ai-crm
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer, type Server } from 'node:http'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'

const USER = '11111111-1111-4111-8111-111111111111'
const NUMBER = '22222222-2222-4222-8222-222222222222'
const CONTACT = '33333333-3333-4333-8333-333333333333'
const tables: Record<string, Row[]> = {
  system_settings: [{ key: 'ai_deepseek_api_key', value: JSON.stringify('sk-test') }],
  users: [{ id: USER, role: 'user', plan_id: 'pro', plan_expires_at: new Date(Date.now() + 1e9).toISOString(), is_active: true }],
  plans: [{ id: 'pro', name: 'Pro', allow_ai: true, max_ai_replies: -1, allow_ai_agent: true, max_ai_agent_actions_month: -1 }],
  whatsapp_instances: [{ id: NUMBER, user_id: USER, status: 'connected', phone_number_id: '1', access_token: 't' }],
  ai_settings: [{ id: 's', user_id: USER, instance_id: NUMBER, is_enabled: true, replies_this_month: 0 }],
  contacts: [{ id: CONTACT, user_id: USER, phone: '201000000000', name: 'Customer', tags: [], variables: {} }],
  messages: [], notifications: [], bot_scheduled_jobs: [], ai_agent_actions: [], ai_agent_configs: [], ai_crm_settings: [],
}
const agent = {
  id: 'agent', user_id: USER, instance_id: NUMBER, enabled: true, review_mode: 'auto', allowed_topics: [], blocked_topics: [],
  max_discount_pct: 0, confidence_threshold: 0.3, hours_mode: 'always', working_hours: {}, timezone: 'UTC', qualify_fields: {}, max_turns_per_day: 100,
}
let db: FakeDb
let provider: Server
let slow = false
let runner: typeof import('../../lib/bot-jobs-runner')
const sent: string[] = []

before(async () => {
  db = await startFakeDb(tables, { rpc: { increment_ai_usage: () => null, ai_consume_quota: () => true, ai_add_tokens: () => null } })
  process.env.NEXT_PUBLIC_SUPABASE_URL = db.url
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test'
  provider = createServer((req, res) => {
    let raw = ''
    req.on('data', c => { raw += c }).on('end', () => {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      if (slow) return res.write('\n')
      const content = JSON.parse(raw).response_format ? JSON.stringify({ reply: 'We open at 9.', confidence: 0.95, topic: 'hours', language: 'en', actions: [] }) : 'We open at 9.'
      res.end(JSON.stringify({ choices: [{ message: { content } }], usage: {} }))
    })
  })
  await new Promise<void>(r => provider.listen(0, '127.0.0.1', () => r()))
  const { port } = provider.address() as { port: number }
  const realFetch = globalThis.fetch
  globalThis.fetch = ((url: string | URL | Request, init?: RequestInit) =>
    realFetch(String(url).startsWith('https://api.deepseek.com') ? `http://127.0.0.1:${port}/` : url, init)) as typeof fetch
  const wa = await import('../../lib/wa-smart-send')
  Object.defineProperty(wa, 'smartSend', { value: async (p: { text: string }) => { sent.push(p.text); return { messageId: 'wamid' } } })
  runner = await import('../../lib/bot-jobs-runner')
})
after(async () => { provider.closeAllConnections(); provider.close(); await db.close() })

for (const [name, configs] of [['plain AI reply', []], ['AI sales agent', [agent]]] as const) {
  test(`${name}: a model that is too slow is asked again in the next run`, async () => {
    const now = new Date().toISOString()
    tables.ai_agent_configs = [...configs]
    const job: Row = { id: name, user_id: USER, instance_id: NUMBER, kind: 'ai_reply', status: 'pending', attempts: 0, run_at: now, payload: { from: '201000000000', message: 'When do you open?', contact_id: CONTACT, queued_at: now } }
    tables.bot_scheduled_jobs = [job]
    sent.length = 0
    slow = true
    await runner.processDueBotJobs({ budgetMs: configs.length ? 8000 : 4000 })
    assert.deepEqual([job.status, job.attempts, sent.length], ['pending', 1, 0])
    slow = false
    job.run_at = now
    await runner.processDueBotJobs()
    assert.equal(job.status, 'done')
    assert.equal(sent.length, 1)
    assert.match(sent[0], /We open at 9\./)
  })
}
