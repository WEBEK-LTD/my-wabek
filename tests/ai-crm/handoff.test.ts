// When the AI goes silent for a customer and when it comes back: node scripts/run-ts-tests.mjs tests/ai-crm
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import type { Row } from '../governance/fake-postgrest'
import { agent, NUMBER, sent, startStack, stopStack, tables, USER } from './stack'

const CUSTOMER = '44444444-4444-4444-8444-444444444444'
const CHAT = '55555555-5555-4555-8555-555555555555'

before(startStack)
after(stopStack)

/** A customer with one open conversation on a number with these agent settings (none: the plain AI reply). */
function customer(...configs: Row[]) {
  const contact: Row = { id: CUSTOMER, user_id: USER, phone: '201000000001', name: 'Customer', tags: [], variables: {} }
  const chat: Row = { id: CHAT, owner_id: USER, contact_id: CUSTOMER, instance_id: NUMBER, status: 'open', priority: 'normal' }
  tables.contacts = [...tables.contacts.filter(c => c.id !== CUSTOMER), contact]
  Object.assign(tables, { conversation_assignments: [chat], ai_agent_configs: configs, ai_agent_actions: [], ai_conversation_insights: [], notifications: [] })
  return { contact, chat }
}
/** The customer writes; whether something was sent back. */
async function write(message: string): Promise<boolean> {
  const { processAIReply } = await import('../../lib/ai-engine')
  const before = sent.length
  await processAIReply({ userId: USER, instanceId: NUMBER, instance: tables.whatsapp_instances[0], from: '201000000001', message, contactId: CUSTOMER })
  return sent.length > before
}
async function resolve(id = CHAT) {
  const { endHandoff } = await import('../../lib/ai-crm/pause')
  const { supabaseAdmin } = await import('../../lib/supabase')
  await endHandoff(supabaseAdmin(), USER, { id, contact_id: CUSTOMER })
}
async function setPause(reason: 'manual' | null) {
  const { setAiPause } = await import('../../lib/ai-crm/pause')
  const { supabaseAdmin } = await import('../../lib/supabase')
  await setAiPause(supabaseAdmin(), USER, CUSTOMER, reason)
}

test('the daily reply limit is no opt-out: silent until midnight of the account, the team is told once', async t => {
  const { contact, chat } = customer({ ...agent, max_turns_per_day: 1 })
  tables.users[0].timezone = 'Asia/Riyadh'
  t.after(() => { delete tables.users[0].timezone })
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-03-01T20:30:00Z') }) // 23:30 in Riyadh
  assert.equal(await write('When do you open?'), true)
  assert.equal(await write('And on Friday?'), false)
  assert.deepEqual([chat.priority, tables.notifications.length, !!contact.ai_opted_out], ['high', 1, false])
  assert.equal(await write('Hello?'), false)
  assert.equal(tables.notifications.length, 1)
  t.mock.timers.setTime(Date.parse('2026-03-01T21:05:00Z')) // 00:05, the next day there
  assert.equal(await write('Are you open now?'), true)
})

test('a hand-off ends when its conversation is resolved, also for a customer who was angry', async () => {
  const { contact, chat } = customer({ ...agent, handoff_negative: true })
  tables.ai_conversation_insights = [{ id: 'i', user_id: USER, contact_id: CUSTOMER, sentiment: 'angry' }]
  assert.equal(await write('Where is my order?'), false)
  assert.deepEqual([contact.ai_opted_out, contact.ai_paused_reason, chat.priority], [true, 'angry', 'urgent'])
  await resolve('66666666-6666-4666-8666-666666666666') // another conversation of the same customer
  assert.equal(await write('Hello?'), false)
  await resolve()
  assert.deepEqual([contact.ai_opted_out, contact.ai_paused_reason], [false, null])
  assert.equal(await write('When do you open?'), true)
})

for (const [name, configs] of [['AI sales agent', [agent]], ['plain AI reply', []]] as const) {
  test(`${name}: a customer who asked for a person, and a switch made by the team, stay with the team`, async () => {
    const { contact } = customer(...configs)
    await write('agent')
    await resolve()
    assert.deepEqual([contact.ai_opted_out, contact.ai_paused_reason], [true, 'explicit_request'])
    await setPause(null)
    assert.equal(await write('When do you open?'), true)
    await setPause('manual')
    await resolve()
    assert.equal(await write('When do you open?'), false)
  })
}
