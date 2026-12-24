// Live translation of customer messages: node scripts/run-ts-tests.mjs tests/ai-crm
import { after, before, test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { CONTACT, model, quota, startStack, stopStack, tables, USER } from './stack'

before(startStack)
after(stopStack)

/** Writes `EN <text>` for every message. Like a provider it stops at max_tokens (about 3 characters each). */
const translator: typeof model.answer = r => {
  const items = JSON.parse(r.messages[1].content.split('\n')[1]) as { id: string; text: string }[]
  return JSON.stringify({ items: items.map(x => ({ id: x.id, text: `EN ${x.text}`, source_lang: 'ar' })) }).slice(0, r.max_tokens * 3)
}
/** Messages of a customer (their ids) and the model that translates them. */
function conversation(t: TestContext, texts: string[], answer = translator) {
  Object.assign(tables.plans[0], { allow_ai_translation: true, max_ai_translations_month: 100 })
  tables.ai_message_annotations = []
  tables.messages = texts.map((content, i) => ({
    id: `66666666-6666-4666-8666-6666666666${10 + i}`, user_id: USER, contact_id: CONTACT, content, type: 'text', direction: 'inbound',
  }))
  quota.used = 0
  model.answer = answer
  t.after(() => model.reset())
  return tables.messages.map(m => String(m.id))
}
async function translate(ids: string[]) {
  const { translateInbound } = await import('../../lib/ai-crm/translate')
  const { planAccess } = await import('../../lib/ai-crm/server')
  const { supabaseAdmin } = await import('../../lib/supabase')
  return translateInbound(supabaseAdmin(), USER, await planAccess(USER), ids, 'en', null)
}

test('twenty short messages are all translated', async t => {
  const ids = conversation(t, Array.from({ length: 20 }, (_, i) => `كم سعر المنتج ${i}؟`))
  const { translations } = await translate(ids)
  assert.deepEqual(Object.keys(translations).sort(), ids)
  assert.equal(translations[ids[7]].text, 'EN كم سعر المنتج 7؟')
  assert.deepEqual([quota.used, tables.ai_message_annotations.length], [20, 20])
})

test('messages without a readable translation cost no quota', async t => {
  const long = 'طلبي لم يصل '.repeat(100)
  const ids = conversation(t, [long, 'شكرا لكم', `${long}!`], r => r.messages[1].content.includes('!') ? '{"items": [{"id": "1", "te' : translator(r))
  const r = await translate(ids)
  assert.deepEqual([Object.keys(r.translations), r.failed, quota.used], [ids.slice(0, 2), [ids[2]], 2])
  await assert.rejects(translate([ids[2]]), { code: 'ai_bad_output', status: 502 })
  assert.equal(quota.used, 2)
})
