import { test } from 'node:test'
import assert from 'node:assert/strict'
import { advance, newEnrolmentState, pickVariant, compareField, replyMatches, nextWindowStart, waitKey, eventMatchesKey, type Effects, type RunEnv, type ActionOutcome } from '../../lib/journeys/interpreter'
import { validateGraph, sanitizeGraph } from '../../lib/journeys/graph'
import { abVariants, getNodeType, registerNodeType } from '../../lib/journeys/registry'
import type { ContactSnap, JGraph } from '../../lib/journeys/types'

const contact = (): ContactSnap => ({ id: 'c1', phone: '966501234567', name: 'Sara', email: null, tags: [], lifecycle_stage: 'lead', lead_score: 10, variables: {} })
const personalize: RunEnv['personalize'] = (t, c) => t.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (_m, k) => (k === 'name' ? c.name || '' : String(c.variables?.[k] ?? '')))

function env(g: JGraph, clock: { t: number }, over: Partial<Effects> = {}, sent: Array<{ type: string; text?: unknown }> = []): RunEnv {
  const c = contact()
  return {
    graph: g, contact: c, now: () => clock.t, tz: 'Asia/Riyadh', seed: 'enrol-1', personalize,
    effects: {
      action: async ({ node, config }): Promise<ActionOutcome> => {
        sent.push({ type: node.type, text: config.text })
        if (node.type === 'act.add_tag') c.tags.push(String(config.tag))
        return { status: 'done' }
      },
      inSegment: async () => false,
      goalMet: async (goal, ct) => goal.goal === 'tag' && ct.tags.includes(String(goal.value)),
      eventSince: async () => false,
      ...over,
    },
  }
}

const N = (id: string, type: string, config: Record<string, unknown> = {}) => ({ id, type, position: { x: 0, y: 0 }, config: { ...getNodeType(type)!.defaults(), ...config } })
const E = (source: string, target: string, sourceHandle: string | null = null) => ({ id: `${source}-${target}-${sourceHandle || 'n'}`, source, target, sourceHandle })

const welcome: JGraph = {
  nodes: [
    N('t', 'trigger.tag_added', { tag: 'new' }),
    N('m1', 'act.wa_text', { text: 'Hi {{name}}' }),
    N('w', 'wait.event', { event: 'reply', timeout_amount: 1, timeout_unit: 'days' }),
    N('c', 'cond.reply', { op: 'any_keyword', value: 'yes, نعم' }),
    N('m2', 'act.wa_text', { text: 'Great!' }),
    N('m3', 'act.wa_text', { text: 'Maybe later' }),
    N('nudge', 'act.wa_text', { text: 'Still there?' }),
  ],
  edges: [E('t', 'm1'), E('m1', 'w'), E('w', 'c', 'event'), E('w', 'nudge', 'timeout'), E('c', 'm2', 'yes'), E('c', 'm3', 'no')],
}

test('graph validation: valid journey; an open branch is a warning, a last step is not', () => {
  const r = validateGraph(welcome)
  assert.deepEqual(r.errors, [])
  assert.ok(!r.warnings.some(w => w.nodeId === 'm2'))
  const open = validateGraph({ ...welcome, edges: welcome.edges.filter(e => e.sourceHandle !== 'no') })
  assert.ok(open.warnings.some(w => w.code === 'open_output' && w.nodeId === 'c'))
})

test('graph validation: errors', () => {
  assert.deepEqual(validateGraph({ nodes: [], edges: [] }).errors.map(e => e.code), ['empty'])
  const noTrig = validateGraph({ nodes: [N('m', 'act.wa_text', { text: 'x' })], edges: [] })
  assert.ok(noTrig.errors.some(e => e.code === 'no_trigger'))
  const loop = validateGraph({ nodes: [N('t', 'trigger.manual'), N('a', 'act.add_tag', { tag: 'x' }), N('b', 'act.remove_tag', { tag: 'x' })], edges: [E('t', 'a'), E('a', 'b'), E('b', 'a')] })
  assert.ok(loop.errors.some(e => e.code === 'loop_without_wait'))
  const loopWithWait = validateGraph({ nodes: [N('t', 'trigger.manual'), N('a', 'act.add_tag', { tag: 'x' }), N('w', 'wait.duration')], edges: [E('t', 'a'), E('a', 'w'), E('w', 'a')] })
  assert.ok(!loopWithWait.errors.some(e => e.code === 'loop_without_wait'))
  const loopInWindow = validateGraph({ nodes: [N('t', 'trigger.manual'), N('a', 'act.add_tag', { tag: 'x' }), N('w', 'wait.window')], edges: [E('t', 'a'), E('a', 'w'), E('w', 'a')] })
  assert.ok(loopInWindow.errors.some(e => e.code === 'loop_without_wait'))
  const bad = validateGraph({ nodes: [N('t', 'trigger.manual'), N('m', 'act.wa_text', { text: '' }), N('x', 'cond.field')], edges: [E('t', 'm'), E('m', 'x', 'yes')] })
  assert.ok(bad.errors.some(e => e.code === 'text_required' && e.nodeId === 'm'))
  assert.ok(bad.errors.some(e => e.code === 'bad_handle'))
  const two = validateGraph({ nodes: [N('t', 'trigger.manual'), N('t2', 'trigger.manual')], edges: [] })
  assert.ok(two.errors.some(e => e.code === 'many_triggers'))
})

test('sanitizeGraph drops bad edges, rejects junk', () => {
  assert.equal(sanitizeGraph(null), null)
  assert.equal(sanitizeGraph({ nodes: [{ id: 'bad id', type: 'x' }], edges: [] }), null)
  const g = sanitizeGraph({ nodes: [{ id: 'a', type: 'trigger.manual', position: { x: 1.4, y: 'q' }, config: { 'bad key': 1, ok: 'v' } }], edges: [{ id: 'e', source: 'a', target: 'zz' }] })!
  assert.equal(g.edges.length, 0)
  assert.deepEqual(g.nodes[0].position, { x: 1, y: 0 })
  assert.deepEqual(g.nodes[0].config, { ok: 'v' })
})

test('advance: send, wait for reply, branch on reply', async () => {
  const clock = { t: Date.UTC(2026, 11, 14, 9, 0) }
  const sent: Array<{ type: string; text?: unknown }> = []
  const e = env(welcome, clock, {}, sent)
  let r = await advance(e, newEnrolmentState(welcome, {}, clock.t), { kind: 'start' })
  assert.equal(r.state.status, 'waiting')
  assert.equal(r.state.node, 'w')
  assert.equal(r.state.waitEvent, 'reply')
  assert.deepEqual(sent.map(s => s.text), ['Hi Sara'])
  assert.deepEqual(r.entered, ['t', 'm1', 'w'])
  // A tick before the timeout does nothing.
  clock.t += 3_600_000
  const same = await advance(e, r.state, { kind: 'tick' })
  assert.equal(same.state.status, 'waiting')
  r = await advance(e, r.state, { kind: 'event', event: { type: 'reply', text: 'نعم' } })
  assert.equal(r.state.status, 'completed')
  assert.deepEqual(sent.map(s => s.text), ['Hi Sara', 'Great!'])
})

test('advance: event wait times out', async () => {
  const clock = { t: Date.UTC(2026, 11, 14, 9, 0) }
  const sent: Array<{ type: string; text?: unknown }> = []
  const e = env(welcome, clock, {}, sent)
  let r = await advance(e, newEnrolmentState(welcome, {}, clock.t), { kind: 'start' })
  clock.t += 86_400_000
  r = await advance(e, r.state, { kind: 'tick' })
  assert.equal(r.state.status, 'completed')
  assert.deepEqual(sent.map(s => s.text), ['Hi Sara', 'Still there?'])
})

test('advance: goal reached exits as converted', async () => {
  const g: JGraph = {
    nodes: [N('t', 'trigger.manual'), N('a', 'act.add_tag', { tag: 'buyer' }), N('m', 'act.wa_text', { text: 'never' }), N('goal', 'goal', { goal: 'tag', value: 'buyer' })],
    edges: [E('t', 'a'), E('a', 'm')],
  }
  const clock = { t: 1_000_000 }
  const sent: Array<{ type: string; text?: unknown }> = []
  const r = await advance(env(g, clock, {}, sent), newEnrolmentState(g, {}, clock.t), { kind: 'start' })
  assert.equal(r.state.status, 'converted')
  assert.equal(r.endedAt, 'goal')
  assert.deepEqual(sent.map(s => s.type), ['act.add_tag'])
})

test('advance: duration wait then deferred send (quiet hours) then resume', async () => {
  const g: JGraph = { nodes: [N('t', 'trigger.manual'), N('w', 'wait.duration', { amount: 2, unit: 'hours' }), N('m', 'act.wa_text', { text: 'Hello' })], edges: [E('t', 'w'), E('w', 'm')] }
  const clock = { t: 0 }
  let calls = 0
  const e = env(g, clock, { action: async () => (++calls === 1 ? { status: 'deferred', until: 5 * 3_600_000, reason: 'quiet_hours' } : { status: 'done' }) })
  let r = await advance(e, newEnrolmentState(g, {}, 0), { kind: 'start' })
  assert.equal(r.state.waitUntil, 2 * 3_600_000)
  clock.t = 2 * 3_600_000
  r = await advance(e, r.state, { kind: 'tick' })
  assert.equal(r.state.status, 'waiting')
  assert.equal(r.state.node, 'm')
  assert.equal(r.state.waitUntil, 5 * 3_600_000)
  clock.t = 5 * 3_600_000
  r = await advance(e, r.state, { kind: 'tick' })
  assert.equal(r.state.status, 'completed')
  assert.equal(calls, 2)
  assert.deepEqual(r.entered, []) // the deferred node is not counted twice
})

test('advance: a failed action is counted but the journey continues', async () => {
  const g: JGraph = { nodes: [N('t', 'trigger.manual'), N('h', 'act.webhook', { url: 'https://example.com/x' }), N('m', 'act.wa_text', { text: 'Hi' })], edges: [E('t', 'h'), E('h', 'm')] }
  const r = await advance(env(g, { t: 0 }, { action: async ({ node }) => (node.type === 'act.webhook' ? { status: 'failed', reason: 'http_500' } : { status: 'done' }) }), newEnrolmentState(g, {}, 0), { kind: 'start' })
  assert.equal(r.state.status, 'completed')
  assert.deepEqual(r.failedNodes, ['h'])
})

test('A/B split is deterministic and respects weights', () => {
  const v = abVariants({ variants: [{ key: 'a', weight: 70 }, { key: 'b', weight: 30 }] })
  let a = 0
  for (let i = 0; i < 2000; i++) if (pickVariant(v, `seed-${i}`) === 'a') a++
  assert.ok(a > 1250 && a < 1550, `a=${a}`)
  assert.equal(pickVariant(v, 'x'), pickVariant(v, 'x'))
})

test('field / reply comparisons', () => {
  assert.equal(compareField(['VIP', 'new'], 'contains', 'vip'), true)
  assert.equal(compareField(['VIP'], 'not_contains', 'new'), true)
  assert.equal(compareField('42', 'gt', '40'), true)
  assert.equal(compareField('', 'is_not_set', ''), true)
  assert.equal(compareField(null, 'gt', '1'), false)
  assert.equal(replyMatches('نعم أكيد', 'any_keyword', 'yes,نعم'), true)
  assert.equal(replyMatches('٣', 'is_number', ''), true)
  assert.equal(replyMatches('', 'any_reply', ''), true) // a photo
  assert.equal(replyMatches(undefined, 'any_reply', ''), false)
})

test('time window: next opening in the contact time zone', () => {
  // Monday 2026-12-14 20:00 UTC = 23:00 Riyadh → next 10:00 Riyadh (07:00 UTC) Tuesday.
  const t = nextWindowStart(Date.UTC(2026, 11, 14, 20, 0), 'Asia/Riyadh', [0, 1, 2, 3, 4, 5, 6], '10:00', '18:00')
  assert.equal(new Date(t).toISOString(), '2026-12-15T07:00:00.000Z')
  // Weekdays only (Mon–Fri): Friday evening → Monday morning.
  const f = nextWindowStart(Date.UTC(2026, 11, 18, 18, 0), 'UTC', [1, 2, 3, 4, 5], '09:00', '17:00')
  assert.equal(new Date(f).toISOString(), '2026-12-21T09:00:00.000Z')
  // Inside the window → now.
  const now = Date.UTC(2026, 11, 15, 12, 0)
  assert.equal(nextWindowStart(now, 'UTC', [2], '09:00', '17:00'), now)
})

test('wait keys and events', () => {
  assert.equal(waitKey({ event: 'api_event', name: 'Paid.Invoice' }), 'api:paid.invoice')
  assert.equal(eventMatchesKey('api:paid.invoice', { type: 'api_event', name: 'paid.INVOICE' }), true)
  assert.equal(eventMatchesKey('tag:vip', { type: 'tag_added', tag: 'VIP' }), true)
  assert.equal(eventMatchesKey('reply', { type: 'order_paid' }), false)
})

test('registry: other areas can register node types', () => {
  registerNodeType({ type: 'act.test_plugin', kind: 'action', group: 'integrations', outputs: () => ['next'], defaults: () => ({}), validate: () => [], adapter: 'test.plugin' })
  const g: JGraph = { nodes: [N('t', 'trigger.manual'), N('p', 'act.test_plugin')], edges: [E('t', 'p')] }
  const r = validateGraph(g, { availableAdapters: new Set() })
  assert.deepEqual(r.errors, [])
  assert.ok(r.warnings.some(w => w.code === 'adapter'))
  assert.throws(() => registerNodeType({ type: 'Bad Type', kind: 'action', group: 'crm', outputs: () => [], defaults: () => ({}), validate: () => [] }))
})

const reminder: JGraph = {
  nodes: [
    N('t', 'trigger.manual'), N('w', 'wait.event', { event: 'order_paid', timeout_amount: 1, timeout_unit: 'hours' }),
    N('thanks', 'act.wa_text', { text: 'Thanks' }), N('remind', 'act.wa_text', { text: 'Please pay' }),
  ],
  edges: [E('t', 'w'), E('w', 'thanks', 'event'), E('w', 'remind', 'timeout')],
}

test('an order paid just before the time is up takes the "happened" path', async () => {
  for (const [paid, text] of [[true, 'Thanks'], [false, 'Please pay']] as const) {
    const clock = { t: Date.UTC(2026, 0, 5, 9) }, sent: Array<{ type: string; text?: unknown }> = []
    const e = env(reminder, clock, { eventSince: async () => paid }, sent)
    const r = await advance(e, newEnrolmentState(reminder), { kind: 'start' })
    clock.t += 3_600_000
    await advance(e, r.state, { kind: 'tick' })
    assert.deepEqual(sent.map(s => s.text), [text])
  }
})

test('when it cannot be looked up whether the event happened, nobody is sent down "timed out"', async () => {
  const clock = { t: Date.UTC(2026, 0, 5, 9) }, sent: Array<{ type: string; text?: unknown }> = []
  const e = env(reminder, clock, { eventSince: async () => { throw new Error('db') } }, sent)
  const r = await advance(e, newEnrolmentState(reminder), { kind: 'start' })
  clock.t += 3_600_000
  await assert.rejects(advance(e, r.state, { kind: 'tick' }))
  assert.equal(sent.length, 0)
})

test('held up by a pause: messages wait for the journey\'s time window', async () => {
  const g: JGraph = {
    nodes: [N('t', 'trigger.manual'), N('win', 'wait.window', { days: [0, 1, 2, 3, 4, 5, 6], start: '10:00', end: '18:00' }), N('w', 'wait.duration', { amount: 1, unit: 'hours' }), N('m', 'act.wa_text', { text: 'Hello' })],
    edges: [E('t', 'win'), E('win', 'w'), E('w', 'm')],
  }
  const clock = { t: Date.UTC(2026, 0, 5, 9) }, sent: Array<{ type: string; text?: unknown }> = [] // 12:00 in Riyadh
  const e = env(g, clock, {}, sent)
  const r = await advance(e, newEnrolmentState(g), { kind: 'start' })
  clock.t = Date.UTC(2026, 0, 5, 23) // 02:00 in Riyadh
  const night = await advance({ ...e, heldUp: true }, r.state, { kind: 'tick' })
  assert.equal(sent.length, 0)
  assert.equal(night.state.waitUntil, Date.UTC(2026, 0, 6, 7))
  clock.t = night.state.waitUntil!
  await advance(e, night.state, { kind: 'tick' })
  assert.deepEqual(sent.map(s => s.text), ['Hello'])
})

test('a loop through a time window goes round once per opening', async () => {
  const g: JGraph = {
    nodes: [N('t', 'trigger.manual'), N('win', 'wait.window', { days: [0, 1, 2, 3, 4, 5, 6], start: '10:00', end: '18:00' }), N('m', 'act.wa_text', { text: 'Hello' })],
    edges: [E('t', 'win'), E('win', 'm'), E('m', 'win')],
  }
  const clock = { t: Date.UTC(2026, 0, 5, 9) }, sent: Array<{ type: string; text?: unknown }> = [] // 12:00 in Riyadh
  const e = env(g, clock, {}, sent)
  const r = await advance(e, newEnrolmentState(g), { kind: 'start' })
  assert.deepEqual([sent.length, r.endedAt, r.state.waitUntil], [1, null, Date.UTC(2026, 0, 6, 7)])
  clock.t = r.state.waitUntil!
  await advance(e, r.state, { kind: 'tick' })
  assert.equal(sent.length, 2)
})

test('a step that is put off again for the same reason is in the history once', async () => {
  const g: JGraph = { nodes: [N('t', 'trigger.manual'), N('m', 'act.wa_text', { text: 'Hello' })], edges: [E('t', 'm')] }
  const clock = { t: Date.UTC(2026, 0, 5, 9) }
  const e = env(g, clock, { action: async () => ({ status: 'deferred', until: clock.t + 600_000, reason: 'number_offline' }) })
  let r = await advance(e, newEnrolmentState(g), { kind: 'start' })
  assert.deepEqual(r.trace.filter(x => x.kind === 'deferred').length, 1)
  for (let i = 0; i < 3; i++) { clock.t = r.state.waitUntil!; r = await advance(e, r.state, { kind: 'tick' }); assert.deepEqual(r.trace, []) }
})
