// The AI stops when the team answers and comes back only when the customer
// waited too long: node scripts/run-ts-tests.mjs tests/ai-crm
import { after, before, test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import type { Row } from '../governance/fake-postgrest'
import { agent, model, NUMBER, sent, startStack, stopStack, tables, USER } from './stack'

const CUSTOMER = '77777777-7777-4777-8777-777777777777'
const CHAT = '88888888-8888-4888-8888-888888888888'
const MIN = 60_000

before(startStack)
after(stopStack)

/** A conversation with a clock: everybody writes "now", `wait` lets time pass and runs the every-minute jobs. */
function conversation(t: TestContext, settings: Row = {}, configs: Row[] = []) {
  tables.contacts = [...tables.contacts.filter(c => c.id !== CUSTOMER), { id: CUSTOMER, user_id: USER, phone: '201000000007', name: 'Customer', tags: [], variables: {} }]
  const chat: Row = { id: CHAT, owner_id: USER, contact_id: CUSTOMER, instance_id: NUMBER, status: 'open', priority: 'normal' }
  Object.assign(tables, { conversation_assignments: [chat], ai_agent_configs: configs, ai_agent_actions: [], messages: [], bot_scheduled_jobs: [], notifications: [] })
  const ai = tables.ai_settings[0]
  Object.assign(ai, { staff_wait_minutes: 60, ...settings })
  t.after(() => { delete ai.staff_wait_minutes; tables.ai_agent_configs = []; model.reset() })
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-05-01T10:00:00Z') })
  const save = (direction: string, content: string, meta: Row = {}) => tables.messages.push({ id: `m${tables.messages.length}`, user_id: USER, instance_id: NUMBER, contact_id: CUSTOMER, direction, content, type: 'text', meta, created_at: new Date().toISOString() })
  const reply = async (run: () => Promise<unknown>) => {
    const from = sent.length
    await run()
    const texts = sent.slice(from)
    for (const x of texts) save('outbound', x, { source: 'ai_assistant' })
    t.mock.timers.tick(1000)
    return texts.length
  }
  return {
    chat, save,
    customer: (content: string) => reply(async () => {
      save('inbound', content)
      const { processAIReply } = await import('../../lib/ai-engine')
      await processAIReply({ userId: USER, instanceId: NUMBER, instance: tables.whatsapp_instances[0], from: '201000000007', message: content, contactId: CUSTOMER })
    }),
    staff: (content: string, meta: Row = { source: 'live_chat', sent_by: 'member' }) => { save('outbound', content, meta); t.mock.timers.tick(1000) },
    wait: (minutes: number) => reply(async () => {
      t.mock.timers.tick(minutes * MIN)
      const { processDueBotJobs } = await import('../../lib/bot-jobs-runner')
      await processDueBotJobs({ budgetMs: 20_000 })
    }),
    waiting: () => tables.bot_scheduled_jobs.filter(j => j.status === 'pending').length,
  }
}

for (const [name, configs] of [['plain reply', []], ['sales agent', [agent]]] as [string, Row[]][]) {
  test(`${name}: quiet once the team answered, back after an hour without an answer, quiet again when the team writes`, async t => {
    const c = conversation(t, {}, configs)
    assert.equal(await c.customer('When do you open?'), 1)
    c.staff('Hello, this is Sara')
    assert.equal(await c.customer('Do you deliver?'), 0)
    assert.equal(await c.customer('To Giza?'), 0)
    assert.equal(c.waiting(), 1)
    assert.equal(await c.wait(58), 0)
    let asked = ''
    model.answer = r => { asked = r.messages.map(m => m.content).join('\n'); return r.response_format ? JSON.stringify({ reply: 'Yes.', confidence: 0.95, topic: 'x', language: 'en', actions: [] }) : 'Yes.' }
    assert.equal(await c.wait(3), 1)
    assert.match(asked, /Do you deliver\?\nTo Giza\?/)
    assert.equal(asked.split('Do you deliver?').length, 2) // not a second time in the history
    assert.equal(await c.customer('Thanks, how much?'), 1) // it has the conversation again
    c.staff('I am back')
    assert.equal(await c.customer('Great'), 0)
  })
}

test('the hour counts from the message the team has not answered', async t => {
  const c = conversation(t)
  c.staff('Hello')
  await c.customer('Price?')
  assert.equal(await c.wait(40), 0)
  c.staff('100')
  await c.customer('And blue?')
  assert.equal(await c.wait(30), 0) // the first question was answered: look again later
  assert.equal(c.waiting(), 1)
  assert.equal(await c.wait(31), 1)
  // Answered in time: nothing is sent.
  c.staff('Blue too')
  await c.customer('OK and red?')
  c.staff('Red too')
  assert.equal(await c.wait(70), 0)
  assert.equal(c.waiting(), 0)
})

test('only a person stops the AI, from wherever they write', async t => {
  const c = conversation(t)
  for (const meta of [{ source: 'campaign' }, { source: 'notification', sent_by: 'member' }, { source: 'api' }, { source: 'support_reply', automated: true }, { source: 'channel_echo', automated: true }, {}]) c.staff('text', meta)
  assert.equal(await c.customer('Hi'), 1)
  for (const meta of [{ source: 'live_chat' }, { source: 'support_reply', automated: false }, { source: 'channel_echo' }, { source: 'commerce', sent_by: 'member' }]) {
    c.staff('text', meta)
    assert.equal(await c.customer('Hi'), 0, JSON.stringify(meta))
    const { resumeAi } = await import('../../lib/ai-crm/staff')
    const { supabaseAdmin } = await import('../../lib/supabase')
    await resumeAi(supabaseAdmin(), { userId: USER, contactId: CUSTOMER, scope: 'instance_id', scopeId: NUMBER })
    t.mock.timers.tick(1000)
  }
})

test('"only after the conversation is resolved": no hour; resolved while the customer waits: no late answer', async t => {
  const c = conversation(t, { staff_wait_minutes: 0 })
  c.staff('Hello')
  assert.equal(await c.customer('Hi'), 0)
  assert.equal(c.waiting(), 0)
  tables.ai_settings[0].staff_wait_minutes = 60
  await c.customer('Still there?')
  Object.assign(c.chat, { status: 'resolved', ai_resumed_at: new Date().toISOString() }) // trigger of migration 578
  assert.equal(await c.wait(61), 0)
  c.chat.status = 'open'
  assert.equal(await c.customer('A new question'), 1)
})

test('"Turn AI back on": the customer who waits is answered at the next run', async t => {
  const c = conversation(t)
  c.staff('Hello')
  await c.customer('Hi')
  const { resumeNow } = await import('../../lib/ai-crm/staff')
  const { supabaseAdmin } = await import('../../lib/supabase')
  await resumeNow(supabaseAdmin(), { userId: USER, contactId: CUSTOMER, scope: 'instance_id', scopeId: NUMBER }, CHAT)
  assert.equal(await c.wait(1), 1)
  assert.equal(await c.customer('Thanks'), 1)
})

test('a voice note the team did not answer is answered from its transcript, a photo is left to the team', async t => {
  const c = conversation(t)
  c.staff('Hello')
  c.save('inbound', '[image]')
  tables.ai_message_annotations = [{ message_id: `m${tables.messages.length}`, transcript: 'Do you open on Friday?' }]
  t.after(() => { tables.ai_message_annotations = [] })
  c.save('inbound', '[audio]')
  let asked = ''
  model.answer = r => { asked = r.messages.map(m => m.content).join('\n'); return 'Yes.' }
  const { processAIReply } = await import('../../lib/ai-engine')
  await processAIReply({ userId: USER, instanceId: NUMBER, instance: tables.whatsapp_instances[0], from: '201000000007', message: 'Do you open on Friday?', contactId: CUSTOMER })
  assert.equal(c.waiting(), 1)
  assert.equal(await c.wait(61), 1)
  assert.match(asked, /Do you open on Friday\?/)
  c.staff('Yes')
  c.save('inbound', '[image]')
  assert.equal(await c.wait(61), 0)
})

test('a person who answers while the AI is writing wins', async t => {
  const c = conversation(t)
  model.answer = () => { c.save('outbound', 'I have it', { source: 'live_chat', sent_by: 'member' }); tables.messages[tables.messages.length - 1].created_at = new Date(Date.now() + 1).toISOString(); return 'From the AI' }
  assert.equal(await c.customer('Hi'), 0)
})
