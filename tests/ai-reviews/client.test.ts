// The platform's AI provider: what is sent to it, how long we wait, and the
// settings it is configured with.
import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer, type Server } from 'node:http'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'

let db: FakeDb
let provider: Server
let ai: typeof import('../../lib/ai-client')
let settings: typeof import('../../lib/settings')
let sent: { url: string; body: Row }[] = []
let dbDown = false
/** Headers at once, then keep-alive lines and never an answer: DeepSeek under load. */
let slow = false
let busy = false
const tables: Record<string, Row[]> = { system_settings: [] }
const save = (key: string, value: unknown) => tables.system_settings.push({ key, value: JSON.stringify(value) })
const ask = async (body: object = {}, options?: object, client?: object) => {
  const c = await ai.getAIClient(client)
  return c.client.chat.completions.create({ model: c.model, messages: [{ role: 'user', content: 'Hi' }], ...body } as never, options) as Promise<{ choices: { message: { content: string } }[] }>
}

before(async () => {
  db = await startFakeDb(tables)
  process.env.NEXT_PUBLIC_SUPABASE_URL = db.url
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test'
  delete process.env.DEEPSEEK_API_KEY
  provider = createServer((req, res) => {
    if (busy) { res.writeHead(429, { 'Retry-After': '3' }); return res.end('{}') }
    res.writeHead(200, { 'Content-Type': 'application/json' })
    if (!slow) return res.end(JSON.stringify({ choices: [{ message: { content: 'Hello' } }] }))
    const beat = setInterval(() => res.write('\n'), 100)
    res.on('close', () => clearInterval(beat))
  })
  await new Promise<void>(r => provider.listen(0, '127.0.0.1', () => r()))
  const { port } = provider.address() as { port: number }
  const realFetch = globalThis.fetch
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const address = String(url instanceof Request ? url.url : url)
    if (!/^https:\/\/api\.(deepseek|openai)\.com/.test(address)) return dbDown ? new Response('{"message":"down"}', { status: 500 }) : realFetch(url, init)
    sent.push({ url: address, body: JSON.parse(String(init!.body)) })
    return realFetch(`http://127.0.0.1:${port}/`, init)
  }) as typeof fetch
  ai = await import('../../lib/ai-client')
  settings = await import('../../lib/settings')
})
after(async () => { provider.closeAllConnections(); provider.close(); await db.close() })
beforeEach(() => { tables.system_settings.length = 0; settings.clearSettingsCache(); sent = []; slow = busy = dbDown = false })

test('DeepSeek is asked to answer without thinking first', async () => {
  save('ai_deepseek_api_key', 'sk-test')
  assert.equal((await ask({ max_tokens: 10 })).choices[0].message.content, 'Hello')
  assert.equal(sent[0].url, 'https://api.deepseek.com/chat/completions')
  assert.equal(sent[0].body.model, 'deepseek-v4-flash')
  assert.deepEqual(sent[0].body.thinking, { type: 'disabled' })
  await ask({ thinking: { type: 'enabled' } })
  assert.deepEqual(sent[1].body.thinking, { type: 'enabled' }, 'a caller can still ask for it')
})

test('OpenAI does not get fields it does not know', async () => {
  save('ai_deepseek_api_key', 'sk-test'); save('ai_provider', 'openai')
  await ask()
  assert.equal(sent[0].url, 'https://api.openai.com/v1/chat/completions')
  assert.ok(!('thinking' in sent[0].body))
})

test('the time limit covers the answer, not only its headers', async () => {
  save('ai_deepseek_api_key', 'sk-test')
  slow = true
  for (const [options, client] of [[undefined, { timeoutMs: 1000, maxRetries: 0 }], [{ timeout: 300 }, { maxRetries: 0 }]] as const) {
    const start = Date.now()
    await assert.rejects(ask({}, options, client), e => ai.isTimeoutError(e))
    assert.ok(Date.now() - start < 2500, `${Date.now() - start} ms`)
  }
})

test('the time limit covers the wait the provider asks for before a retry', async () => {
  save('ai_deepseek_api_key', 'sk-test')
  busy = true
  const start = Date.now()
  await assert.rejects(ask({}, undefined, { timeoutMs: 1000, maxRetries: 1 }), e => ai.isTimeoutError(e))
  assert.ok(Date.now() - start < 2500, `${Date.now() - start} ms`)
})

test('a setting is found however many other rows there are', async () => {
  for (let i = 0; i < 1500; i++) save(`wix_sent_${i}`, '1')
  save('allow_registration', 'false')
  assert.equal(await settings.getSetting('allow_registration', 'true'), 'false')
  assert.equal(await settings.getSetting('not_saved', 'default'), 'default')
  save('gsc_oauth', { token: 'x' })
  assert.equal(await settings.getSetting('gsc_oauth'), null, 'internal state is not a setting')
})

test('the last known value is kept while the database does not answer', async t => {
  save('max_login_attempts', 3)
  assert.equal(await settings.getSetting('max_login_attempts', 5), 3)
  const now = Date.now
  t.after(() => { Date.now = now })
  Date.now = () => now() + 2 * 60_000
  dbDown = true
  assert.equal(await settings.getSetting('max_login_attempts', 5), 3)
  assert.equal(await settings.getSetting('otp_expiry_minutes', 10), 10)
})
