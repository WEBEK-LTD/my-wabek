// The builder's rules: what a changed setting leaves behind, what publishing refuses or warns about, starters for official numbers.
import test from 'node:test'
import assert from 'node:assert/strict'
import { beforeAnyReply, dropGoneOutputs, sanitizeGraph, validateGraph } from '../../lib/journeys/graph'
import { addVariant } from '../../lib/journeys/registry'
import { JOURNEY_TEMPLATES, templateGraph } from '../../lib/journeys/templates'
import { DEFAULT_SIM_CONTACT, checkAssertions, sanitizeAssertions, sanitizeRunSettings, simulateJourney } from '../../lib/journeys/sandbox'
import type { JGraph, JNode, NodeConfig } from '../../lib/journeys/types'

const N = (id: string, type: string, config: NodeConfig = {}): JNode => ({ id, type, position: { x: 0, y: 0 }, config })
const E = (a: string, b: string, h: string | null = null) => ({ id: `${a}-${h || 'n'}-${b}`, source: a, target: b, sourceHandle: h })
const codes = (g: JGraph, opts = {}) => { const v = validateGraph(g, opts); return { errors: v.errors.map(e => e.code), warnings: v.warnings.map(w => `${w.code}:${w.nodeId}`) } }

test('a removed A/B variant or a goal that ends the journey takes its connection along', () => {
  const split = (keys: string[]) => N('s', 'cond.ab_split', { variants: keys.map(key => ({ key, weight: 50 })) })
  const g: JGraph = { nodes: [N('t', 'trigger.manual'), split(['a', 'b']), N('x', 'exit'), N('g', 'goal', { goal: 'order_paid', exit: true })],
    edges: [E('t', 's'), E('s', 'x', 'a'), E('s', 'x', 'b'), E('s', 'x', 'c'), E('g', 'x')] }
  assert.deepEqual(dropGoneOutputs(g).edges.map(e => e.id), ['t-n-s', 's-a-x', 's-b-x'])
  // Old drafts carry such connections: they are read without them.
  assert.equal(sanitizeGraph(g)!.edges.length, 3)
  const kept: JGraph = { nodes: [split(['a', 'b', 'c'])], edges: [] }
  assert.equal(dropGoneOutputs(kept), kept)
})

test('a new variant gets the first free letter', () => {
  assert.deepEqual(addVariant([{ key: 'a', weight: 50 }, { key: 'c', weight: 50 }])!.map(v => v.key), ['a', 'c', 'b'])
  assert.equal(addVariant(['a', 'b', 'c', 'd'].map(key => ({ key, weight: 25 }))), null)
})

test('a stage has to belong to the pipeline of the step', () => {
  const S1 = '11111111-1111-4111-8111-111111111111', S2 = '22222222-2222-4222-8222-222222222222'
  const stages = new Map([[S1, 'sales'], [S2, 'support']])
  const g = (config: NodeConfig): JGraph => ({ nodes: [N('t', 'trigger.manual'), N('d', 'act.create_deal', { title: 'x', ...config })], edges: [E('t', 'd')] })
  assert.deepEqual(codes(g({ pipeline_id: 'support', stage_id: S1 }), { stages }).errors, ['stage_other_pipeline'])
  assert.deepEqual(codes(g({ pipeline_id: 'sales', stage_id: S1 }), { stages }).errors, [])
  assert.deepEqual(codes(g({ pipeline_id: '', stage_id: S1 }), { stages }).errors, [])
  assert.deepEqual(codes(g({ pipeline_id: 'sales', stage_id: '' }), { stages }).errors, [])
  assert.deepEqual(codes(g({ pipeline_id: 'sales', stage_id: 'deleted' }), { stages }).errors, ['stage_other_pipeline'])
  assert.deepEqual(codes(g({ pipeline_id: 'support', stage_id: S1 })).errors, [])
})

test('paused sequences and flows are pointed out', () => {
  const g: JGraph = { nodes: [N('t', 'trigger.manual'), N('q', 'act.sequence', { sequence_id: 'one' }), N('w', 'act.sequence', { sequence_id: 'two' })], edges: [E('t', 'q'), E('q', 'w')] }
  assert.deepEqual(codes(g, { paused: new Set(['two']) }).warnings, ['paused_target:w'])
})

test('from an official number, free-form messages before the first reply are pointed out', () => {
  const g = templateGraph('welcome', 'en')
  const texts = (set: Set<string>) => g.nodes.filter(n => n.type === 'act.wa_text' && set.has(n.id)).length
  assert.equal(texts(beforeAnyReply(g)), 2) // the welcome and the nudge after the timeout, not the answers
  assert.equal(codes(g, { official: true }).warnings.filter(w => w.startsWith('outside_window')).length, 2)
  assert.equal(codes(g).warnings.length, 0)
})

test('starters for an official number begin with a template step that still has to be chosen', () => {
  for (const t of JOURNEY_TEMPLATES) for (const lang of ['en', 'ar', 'fr', 'tr']) {
    const g = templateGraph(t, lang, { official: true }), v = validateGraph(g, { official: true })
    const steps = g.nodes.filter(n => n.type === 'act.wa_template')
    assert.ok(steps.length > 0, t)
    for (const s of steps) { assert.ok(s.label, `${t} ${lang}`); assert.equal(s.config.language, lang) }
    assert.equal(v.warnings.filter(w => w.code === 'outside_window').length, 0)
    assert.equal(v.errors.filter(e => e.code === 'template_required').length, steps.length)
    assert.equal(templateGraph(t, lang).nodes.filter(n => n.type === 'act.wa_template').length, 0)
  }
})

test('every message knows its step, also when two steps share a moment', async () => {
  const r = await simulateJourney(templateGraph('welcome', 'en'), { ...DEFAULT_SIM_CONTACT, name: 'A', phone: '966500000000' }, [{ kind: 'reply', text: 'yes' }], { startAt: Date.UTC(2026, 0, 1, 10) })
  assert.deepEqual(r.transcript.filter(m => m.step === 0).map(m => m.dir), ['out'])
  assert.equal(r.transcript.find(m => m.dir === 'in')!.step, 1)
  assert.ok(r.transcript.every(m => m.step !== undefined))
})

test('checks: counts from 0 to 500; "Ends as" and the settings of a run', async () => {
  assert.ok(sanitizeAssertions([{ type: 'messages_at_most', value: 0 }, { type: 'messages_at_least', value: 500 }]))
  assert.equal(sanitizeAssertions([{ type: 'messages_at_most', value: 501 }]), null)
  assert.equal(sanitizeAssertions([{ type: 'messages_at_most', value: -1 }]), null)
  const r = await simulateJourney(templateGraph('welcome', 'en'), { ...DEFAULT_SIM_CONTACT, phone: '966500000000' }, [], { startAt: 1 })
  assert.equal(checkAssertions(r, [{ type: 'status', value: 'waiting' }])[0].passed, true)
  assert.deepEqual(sanitizeRunSettings({ use_rules: false, start_at: 1767225600000 }), { use_rules: false, start_at: '2026-01-01T00:00:00.000Z' })
  assert.deepEqual(sanitizeRunSettings({ use_rules: 'yes', start_at: 'soon' }), {})
})
