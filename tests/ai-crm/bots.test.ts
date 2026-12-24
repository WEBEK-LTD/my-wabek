// Chatbots, automations and their queue: node scripts/run-ts-tests.mjs tests/ai-crm
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import type { Row } from '../governance/fake-postgrest'
import { NUMBER, sent, startStack, stopStack, tables, USER } from './stack'

before(startStack)
after(stopStack)
const bot = () => import('../../lib/chatbot-engine')

test('conditions compare like keywords do', async () => {
  const { evaluateCondition: is } = await bot()
  assert.equal(is({ variable: 'city', operator: 'equals', value: 'القاهرة' }, { city: ' القاهره ' }), true)
  assert.equal(is({ variable: 'n', operator: 'equals', value: '12' }, { n: '١٢' }), true)
  assert.equal(is({ variable: 'x', operator: 'contains', value: 'YES' }, { x: 'oh yes please' }), true)
  assert.equal(is({ variable: 'x', operator: 'not_empty' }, { x: '  ' }), false)
})

test('a button is found by its id first, then its text, then its number; so is its branch', async () => {
  const { matchButton, buttonEdge } = await bot()
  const buttons = [{ id: '2', text: 'Prices' }, { id: 'b', text: '1' }]
  assert.equal(matchButton(buttons, '2')?.id, '2')
  assert.equal(matchButton(buttons, '1')?.id, 'b')
  assert.equal(matchButton(buttons, 'prices')?.id, '2')
  const edges = [{ source: 'n', target: 'old', label: 'Prices' }, { source: 'n', target: 'new', label: '2' }]
  assert.equal(buttonEdge(edges, 'n', buttons[0])?.target, 'new')
  assert.equal(buttonEdge(edges.slice(0, 1), 'n', buttons[0])?.target, 'old') // saved long ago
})

test('a photo starts neither a chatbot nor an automation', async () => {
  const { flowTriggerMatches } = await bot()
  const { automationTriggerMatches } = await import('../../lib/automation-engine')
  const flow = { trigger_type: 'keyword', trigger_keywords: ['image'] }
  assert.deepEqual([flowTriggerMatches(flow, '[image]'), flowTriggerMatches(flow, 'send an image')], [false, true])
  const auto = { trigger_type: 'keyword', trigger_value: 'image' }
  assert.deepEqual([automationTriggerMatches(auto, 'message', '[image]'), automationTriggerMatches(auto, 'message', 'image')], [false, true])
})

const job = (id: string, over: Row): Row => ({ id, user_id: USER, instance_id: NUMBER, kind: 'automation_resume', status: 'pending', attempts: 0, run_at: new Date().toISOString(), payload: { flow_id: 'f', from: '201000000000' }, ...over })

test('the runner waits for a job that comes due while it runs, and says which step was too late', async () => {
  tables.automation_flows = []
  tables.message_send_failures = []
  const soon = job('soon', { run_at: new Date(Date.now() + 1500).toISOString() })
  const late = job('late', { run_at: new Date(Date.now() - 3_600_000).toISOString() })
  const later = job('later', { run_at: new Date(Date.now() + 50_000).toISOString() })
  tables.bot_scheduled_jobs = [soon, late, later]
  sent.length = 0
  const { processDueBotJobs } = await import('../../lib/bot-jobs-runner')
  const from = Date.now()
  const r = await processDueBotJobs({ budgetMs: 8000 })
  assert.deepEqual([soon.status, late.status, later.status], ['done', 'done', 'pending'])
  assert.equal(late.last_error, 'skipped:too_late')
  assert.equal('due' in r && r.due, 2)
  assert.ok(Date.now() - from < 5000, 'stops when nothing is coming')
  assert.deepEqual(sent, [])
  assert.deepEqual(tables.message_send_failures.map(m => [m.source, m.error_code, m.to_phone]), [['automation', 'too_late', '201000000000']])
})
