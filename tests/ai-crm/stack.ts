// One database, AI provider and WhatsApp sender for the test files of this
// folder: they run in one process, and lib/supabase reads its address once.
// Load every lib module that needs them inside the tests, after startStack().
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { startFakeDb, type Row } from '../governance/fake-postgrest'

export const USER = '11111111-1111-4111-8111-111111111111'
export const NUMBER = '22222222-2222-4222-8222-222222222222'
export const CONTACT = '33333333-3333-4333-8333-333333333333'
export const tables: Record<string, Row[]> = {
  system_settings: [{ key: 'ai_deepseek_api_key', value: JSON.stringify('sk-test') }],
  users: [{ id: USER, role: 'user', plan_id: 'pro', plan_expires_at: new Date(Date.now() + 1e9).toISOString(), is_active: true }],
  plans: [{ id: 'pro', name: 'Pro', allow_ai: true, max_ai_replies: -1, allow_ai_agent: true, max_ai_agent_actions_month: -1 }],
  whatsapp_instances: [{ id: NUMBER, user_id: USER, status: 'connected', phone_number_id: '1', access_token: 't' }],
  ai_settings: [{ id: 's', user_id: USER, instance_id: NUMBER, is_enabled: true, replies_this_month: 0 }],
  contacts: [{ id: CONTACT, user_id: USER, phone: '201000000000', name: 'Customer', tags: [], variables: {} }],
  messages: [], notifications: [], bot_scheduled_jobs: [], ai_agent_actions: [], ai_agent_configs: [], ai_crm_settings: [],
  conversation_assignments: [], ai_conversation_insights: [], ai_message_annotations: [],
}
export const agent: Row = {
  id: 'agent', user_id: USER, instance_id: NUMBER, enabled: true, review_mode: 'auto', allowed_topics: [], blocked_topics: [],
  max_discount_pct: 0, confidence_threshold: 0.3, hours_mode: 'always', working_hours: {}, timezone: 'UTC', qualify_fields: {}, max_turns_per_day: 100,
}

interface ModelRequest { response_format?: unknown; max_tokens: number; messages: { content: string }[] }
const weOpenAt9 = (r: ModelRequest) => r.response_format ? JSON.stringify({ reply: 'We open at 9.', confidence: 0.95, topic: 'hours', language: 'en', actions: [] }) : 'We open at 9.'
/** What the model writes; `slow`: it never finishes. */
export const model = { slow: false, answer: weOpenAt9, reset() { this.answer = weOpenAt9 } }
/** Units of AI quota in use. */
export const quota = { used: 0 }
/** Texts sent to customers; `whatsapp.error`: nothing can be sent. */
export const sent: string[] = []
export const whatsapp: { error: string | null } = { error: null }

async function start() {
  const db = await startFakeDb(tables, { or: true, rpc: {
    increment_ai_usage: a => { const r = tables.ai_settings.find(x => x.id === a.p_settings_id)!; r.replies_this_month = Number(r.replies_this_month) + 1; return null }, ai_add_tokens: () => null,
    ai_consume_quota: a => { quota.used += Number(a.p_amount); return true },
    // The queue of migration 552, without the turns between accounts.
    bot_jobs_due: a => tables.bot_scheduled_jobs.filter(j => j.status === 'pending' && String(j.run_at) <= String(a.p_until)),
    bot_count_run: a => { const r = Object.values(tables).flat().find(x => x.id === a.p_id)!; r.trigger_count = Number(r.trigger_count || 0) + 1; return null },
    ai_release_quota: a => { quota.used -= Number(a.p_amount); return null },
  } })
  process.env.NEXT_PUBLIC_SUPABASE_URL = db.url
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test'
  process.env.JWT_SECRET = 'test-secret-test-secret-test-secret'
  const provider = createServer((req, res) => {
    let raw = ''
    req.on('data', c => { raw += c }).on('end', () => {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      if (model.slow) return res.write('\n')
      res.end(JSON.stringify({ choices: [{ message: { content: model.answer(JSON.parse(raw)) } }], usage: {} }))
    })
  })
  await new Promise<void>(r => provider.listen(0, '127.0.0.1', () => r()))
  const { port } = provider.address() as AddressInfo
  const realFetch = globalThis.fetch
  globalThis.fetch = ((url: string | URL | Request, init?: RequestInit) =>
    realFetch(String(url).startsWith('https://api.deepseek.com') ? `http://127.0.0.1:${port}/` : url, init)) as typeof fetch
  const wa = await import('../../lib/wa-smart-send')
  Object.defineProperty(wa, 'smartSend', { value: async (p: { text: string }) => { if (whatsapp.error) return { messageId: null, error: whatsapp.error }; sent.push(p.text); return { messageId: 'wamid' } } })
  return async () => { provider.closeAllConnections(); provider.close(); await db.close() }
}
let running: ReturnType<typeof start> | undefined
export const startStack = async () => { await (running ??= start()) }
export const stopStack = async () => { const stop = await running; running = undefined; await stop?.() }
