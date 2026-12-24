import { test } from 'node:test'
import assert from 'node:assert/strict'
import { simulateJourney, simulateAutomation, simulateChatbot, sanitizeScript, sanitizeSimContact, checkAssertions, sanitizeAssertions, DEFAULT_SIM_CONTACT } from '../../lib/journeys/sandbox'
import { templateGraph } from '../../lib/journeys/templates'
import { validateGraph } from '../../lib/journeys/graph'
import { capDecision } from '../../lib/journeys/caps'
import { DEFAULT_RULES } from '../../lib/number-health/send-window'

const contact = sanitizeSimContact({ name: 'Omar', phone: '+966 50 123 4567', tags: ['new-subscriber'] })
const T0 = Date.UTC(2026, 11, 14, 9, 0) // 12:00 in Riyadh

test('every starter template is a valid journey', () => {
  for (const t of ['welcome', 'lead_nurture', 'post_purchase', 'birthday', 'win_back'] as const) {
    for (const lang of ['en', 'ar', 'fr', 'tr']) {
      const g = templateGraph(t, lang)
      const v = validateGraph(g)
      // Segment trigger needs the owner to pick a segment: that is the only allowed error.
      assert.deepEqual(v.errors.filter(e => e.code !== 'segment_required'), [], `${t}/${lang}: ${JSON.stringify(v.errors)}`)
    }
  }
})

test('sandbox journey: welcome template, reply YES, nothing real happens', async () => {
  const g = templateGraph('welcome', 'en')
  const script = sanitizeScript([{ kind: 'reply', text: 'yes please' }])!
  const r = await simulateJourney(g, contact, script, { startAt: T0 })
  const outs = r.transcript.filter(m => m.dir === 'out').map(m => m.text)
  assert.equal(outs.length, 2)
  assert.match(outs[0], /^Hi Omar, welcome/)
  assert.match(outs[1], /WELCOME10/)
  assert.ok(r.contact.tags.includes('subscribed'))
  assert.equal(r.status, 'completed')
  assert.equal(r.steps.length, 2)
  const checks = checkAssertions(r, sanitizeAssertions([{ type: 'message_contains', value: 'welcome10' }, { type: 'has_tag', value: 'subscribed' }, { type: 'status', value: 'completed' }, { type: 'messages_at_most', value: 1 }])!)
  assert.deepEqual(checks.map(c => c.passed), [true, true, true, false])
})

test('sandbox journey: fast-forward through the reply timeout', async () => {
  const g = templateGraph('welcome', 'en')
  const r = await simulateJourney(g, contact, [{ kind: 'skip_wait' }], { startAt: T0 })
  const outs = r.transcript.filter(m => m.dir === 'out').map(m => m.text)
  assert.match(outs[1], /just checking in/)
  assert.ok(r.steps[1].at >= T0 + 2 * 86_400_000)
})

test('sandbox journey: quiet hours defer a send', async () => {
  const g = templateGraph('welcome', 'en')
  const night = Date.UTC(2026, 11, 14, 20, 0) // 23:00 Riyadh
  const r = await simulateJourney(g, contact, [{ kind: 'skip_wait' }], {
    startAt: night, rules: { ...DEFAULT_RULES, ramadan_mode: 'off' }, account: { max_sends_contact_day: 0, max_sends_contact_week: 0, respect_quiet_hours: true, respect_budget: true, instance_id: null },
  })
  assert.equal(r.steps[0].status, 'waiting')
  assert.ok(r.transcript.some(m => m.code === 'deferred'))
  const first = r.transcript.find(m => m.dir === 'out')!
  assert.equal(new Date(first.at).toISOString(), '2026-12-15T06:00:00.000Z') // 09:00 Riyadh
})

test('sandbox automation flow mirrors the flows engine', () => {
  const flow = { trigger_type: 'keyword', trigger_value: 'price, سعر', nodes: [
    { id: 'a', type: 'send_message', data: { text: 'Hi {{name}}, prices:' } },
    { id: 'b', type: 'delay', data: { seconds: '5' } },
    { id: 'c', type: 'tag_contact', data: { tag: 'asked-price' } },
    { id: 'd', type: 'end', data: {} },
    { id: 'e', type: 'send_message', data: { text: 'never' } },
  ] }
  const r = simulateAutomation(flow, contact, [{ kind: 'reply', text: 'hello' }, { kind: 'reply', text: 'what is the سعر?' }], { startAt: T0 })
  assert.deepEqual(r.transcript.filter(m => m.dir === 'out').map(m => m.text), ['Hi Omar, prices:'])
  assert.ok(r.contact.tags.includes('asked-price'))
  assert.equal(r.steps[1].trace[0].detail?.reason, 'trigger_not_matched')
})

test('sandbox chatbot: buttons, question, condition', () => {
  const flow = {
    trigger_type: 'keyword', trigger_keywords: ['menu'],
    nodes: [
      { id: 's', type: 'start', data: {} },
      { id: 'b', type: 'buttons', data: { text: 'Pick one', buttons: [{ id: 'x', text: 'Sales' }, { id: 'y', text: 'Support' }] } },
      { id: 'q', type: 'question', data: { question: 'Your city?', variable: 'city' } },
      { id: 'c', type: 'condition', data: { variable: 'city', operator: 'equals', value: 'Riyadh' } },
      { id: 'ok', type: 'message', data: { text: 'We deliver to {{city}} tomorrow' } },
      { id: 'no', type: 'message', data: { text: 'Delivery takes 3 days' } },
      { id: 'sup', type: 'end', data: { text: 'An agent will reply' } },
    ],
    edges: [
      { id: '1', source: 's', target: 'b' }, { id: '2', source: 'b', target: 'q', label: 'Sales' }, { id: '3', source: 'b', target: 'sup', label: 'Support' },
      { id: '4', source: 'q', target: 'c' }, { id: '5', source: 'c', target: 'ok', label: 'true' }, { id: '6', source: 'c', target: 'no', label: 'false' },
    ],
  }
  const r = simulateChatbot(flow, contact, [{ kind: 'reply', text: 'menu' }, { kind: 'reply', text: '1' }, { kind: 'reply', text: 'Riyadh' }], { startAt: T0 })
  assert.deepEqual(r.transcript.filter(m => m.dir === 'out').map(m => m.text), ['Pick one\n\n1. Sales\n2. Support', 'Your city?', 'We deliver to Riyadh tomorrow'])
  assert.equal(r.status, 'completed')
})

test('script / contact sanitising', () => {
  assert.equal(sanitizeScript([{ kind: 'nope' }]), null)
  assert.equal(sanitizeScript([{ kind: 'wait', minutes: -1 }]), null)
  assert.deepEqual(sanitizeScript([{ kind: 'event', event: 'api_event', name: 'paid' }]), [{ kind: 'event', event: 'api_event', name: 'paid' }])
  const c = sanitizeSimContact({ phone: 'abc', tags: ['a', 'a', ''], lifecycle_stage: 'boss' })
  assert.equal(c.phone, '15550000000')
  assert.deepEqual(c.tags, ['a'])
  assert.equal(c.lifecycle_stage, 'lead')
  assert.deepEqual(Object.keys(DEFAULT_SIM_CONTACT).sort(), Object.keys(c).sort())
})

test('frequency caps', () => {
  const now = 10 * 86_400_000
  assert.deepEqual(capDecision([], now, { perDay: 1, perWeek: 3 }), { ok: true })
  const r = capDecision([now - 3_600_000], now, { perDay: 1, perWeek: 3 })
  assert.equal(r.ok, false)
  if (!r.ok) { assert.equal(r.reason, 'cap_day'); assert.equal(r.until, now - 3_600_000 + 86_400_000 + 1000) }
  const w = capDecision([now - 5 * 86_400_000, now - 3 * 86_400_000, now - 2 * 86_400_000], now, { perDay: 5, perWeek: 3 })
  assert.equal(w.ok, false)
  assert.deepEqual(capDecision([now - 3_600_000], now, { perDay: 0, perWeek: 0 }), { ok: true })
})

test('sandbox chatbot: never the branch of another choice', () => {
  const flow = (edges: { id: string; source: string; target: string; label?: string }[]) => ({
    trigger_type: 'keyword', trigger_keywords: ['menu'],
    nodes: [
      { id: 's', type: 'start', data: {} },
      { id: 'b', type: 'buttons', data: { text: 'Pick', buttons: [{ id: 'x', text: 'One' }, { id: 'y', text: 'Two' }] } },
      { id: 'c', type: 'condition', data: { variable: 'name', operator: 'not_empty' } },
      { id: 'm', type: 'message', data: { text: 'First' } },
    ],
    edges: [{ id: '0', source: 's', target: 'b' }, ...edges],
  })
  const run = (edges: { id: string; source: string; target: string; label?: string }[], ...replies: string[]) => {
    const r = simulateChatbot(flow(edges), contact, ['menu', ...replies].map(text => ({ kind: 'reply' as const, text })), { startAt: T0 })
    return [r.status, ...r.transcript.filter(m => m.dir === 'out').map(m => String(m.text).split('\n')[0])]
  }
  const one = [{ id: '1', source: 'b', target: 'm', label: 'One' }]
  assert.deepEqual(run(one, 'One'), ['completed', 'Pick', 'First'])
  assert.deepEqual(run(one, 'Two'), ['completed', 'Pick'])
  assert.deepEqual(run(one, 'hello'), ['waiting', 'Pick', 'Pick'])
  assert.deepEqual(run(one, 'hello', 'photo'), ['completed', 'Pick', 'Pick'])
  assert.deepEqual(run(one, 'hello', '1'), ['completed', 'Pick', 'Pick', 'First'])
  // Older flows: one unlabelled edge for every answer.
  assert.deepEqual(run([{ id: '1', source: 'b', target: 'm' }], 'Two'), ['completed', 'Pick', 'First'])
  // The condition is met, only "not met" is linked.
  assert.deepEqual(run([{ id: '1', source: 'b', target: 'c' }, { id: '2', source: 'c', target: 'm', label: 'false' }], 'One'), ['completed', 'Pick'])
})
