// CRM journeys — graph sanitising and validation (pure; browser + server).
import { getNodeType } from './registry'
import type { JEdge, JGraph, JNode, NodeConfig } from './types'

export const MAX_NODES = 150
export const MAX_EDGES = 300

export interface GraphIssue { code: string; nodeId?: string; edgeId?: string }
export interface GraphCheck { errors: GraphIssue[]; warnings: GraphIssue[] }

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/

function cleanConfig(raw: unknown, depth = 0): NodeConfig {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || depth > 3) return {}
  const out: NodeConfig = {}
  for (const [k, v] of Object.entries(raw as Record<string, unknown>).slice(0, 40)) {
    if (!/^[A-Za-z0-9_]{1,40}$/.test(k)) continue
    if (typeof v === 'string') out[k] = v.slice(0, 4096)
    else if (typeof v === 'number') { if (Number.isFinite(v)) out[k] = v }
    else if (typeof v === 'boolean' || v === null) out[k] = v
    else if (Array.isArray(v)) out[k] = v.slice(0, 50).map(x => (x && typeof x === 'object' ? cleanConfig(x, depth + 1) : typeof x === 'string' ? x.slice(0, 1000) : x))
    else if (typeof v === 'object') out[k] = cleanConfig(v, depth + 1)
  }
  return out
}

/**
 * Shape-check a graph from a request body (unknown node types are kept — an
 * area's node may not be registered on this server yet — but flagged by
 * validateGraph). Returns null when the payload is not a graph at all.
 */
export function sanitizeGraph(raw: unknown): JGraph | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as { nodes?: unknown; edges?: unknown }
  if (!Array.isArray(r.nodes) || !Array.isArray(r.edges ?? [])) return null
  if (r.nodes.length > MAX_NODES || ((r.edges as unknown[]) || []).length > MAX_EDGES) return null
  const nodes: JNode[] = []
  const ids = new Set<string>()
  for (const x of r.nodes) {
    const o = (x || {}) as Record<string, unknown>
    const id = String(o.id || '')
    const type = String(o.type || '')
    if (!ID_RE.test(id) || ids.has(id) || !/^[a-z0-9_.]{1,64}$/.test(type)) return null
    const pos = (o.position || {}) as Record<string, unknown>
    const px = Number(pos.x), py = Number(pos.y)
    ids.add(id)
    nodes.push({
      id, type,
      position: { x: Number.isFinite(px) ? Math.round(px) : 0, y: Number.isFinite(py) ? Math.round(py) : 0 },
      config: cleanConfig(o.config),
      ...(typeof o.label === 'string' && o.label.trim() ? { label: o.label.trim().slice(0, 80) } : {}),
    })
  }
  const edges: JEdge[] = []
  const eids = new Set<string>()
  for (const x of (r.edges as unknown[]) || []) {
    const o = (x || {}) as Record<string, unknown>
    const id = String(o.id || '')
    const source = String(o.source || ''), target = String(o.target || '')
    if (!ID_RE.test(id) || eids.has(id) || !ids.has(source) || !ids.has(target)) continue
    eids.add(id)
    const h = o.sourceHandle === null || o.sourceHandle === undefined ? null : String(o.sourceHandle).slice(0, 20)
    edges.push({ id, source, target, sourceHandle: h })
  }
  return dropGoneOutputs({ nodes, edges })
}

/**
 * Without the connections of outputs that a setting took away (a removed A/B variant, a goal that
 * now ends the journey): the canvas cannot draw them, so nobody could delete them.
 */
export function dropGoneOutputs(g: JGraph): JGraph {
  const gone = new Set<string>()
  for (const nd of g.nodes) {
    if (nd.type !== 'cond.ab_split' && nd.type !== 'goal') continue
    const outs = getNodeType(nd.type)?.outputs(nd.config) || []
    for (const e of g.edges) if (e.source === nd.id && !outs.includes(edgeHandle(e))) gone.add(e.id)
  }
  return gone.size ? { ...g, edges: g.edges.filter(e => !gone.has(e.id)) } : g
}

/** Handle of an edge, with the single-output default. */
export const edgeHandle = (e: JEdge) => e.sourceHandle || 'next'

/** The node an output handle leads to (or null = the journey ends here). */
export function nextNode(g: JGraph, nodeId: string, handle = 'next'): JNode | null {
  const e = g.edges.find(x => x.source === nodeId && edgeHandle(x) === handle)
  return e ? g.nodes.find(x => x.id === e.target) || null : null
}

export const triggerNode = (g: JGraph): JNode | null => g.nodes.find(x => getNodeType(x.type)?.kind === 'trigger') || null
export const goalNodes = (g: JGraph): JNode[] => g.nodes.filter(x => getNodeType(x.type)?.kind === 'goal')

/** Ids reachable from `start` (following every edge). */
export function reachable(g: JGraph, start: string): Set<string> {
  const seen = new Set<string>([start])
  const stack = [start]
  while (stack.length) {
    const id = stack.pop()!
    for (const e of g.edges) if (e.source === id && !seen.has(e.target)) { seen.add(e.target); stack.push(e.target) }
  }
  return seen
}

/**
 * Steps a contact can reach without having written: the start steps are not messages of the
 * customer, so an official number may only send these steps as an approved template.
 */
export function beforeAnyReply(g: JGraph): Set<string> {
  const start = triggerNode(g)
  if (!start) return new Set()
  const waitsForReply = new Set(g.nodes.filter(n => n.type === 'wait.event' && (n.config.event || 'reply') === 'reply').map(n => n.id))
  return reachable({ nodes: g.nodes, edges: g.edges.filter(e => !(waitsForReply.has(e.source) && edgeHandle(e) === 'event')) }, start.id)
}

/** What validateGraph needs to know about the account. Left out: that check is not made. */
export interface GraphFacts {
  availableAdapters?: ReadonlySet<string>
  /** false: "WhatsApp template" steps cannot go out from the account's numbers. */
  templates?: boolean
  /** true: messages go out from a WhatsApp Cloud API number (24-hour window). */
  official?: boolean
  /** Stage → its pipeline. */
  stages?: ReadonlyMap<string, string>
  /** Sequences and automation flows that are switched off. */
  paused?: ReadonlySet<string>
}

/** A cycle needs a real wait. A time window is none: while it is open the contact goes straight through. */
function hasLoopWithoutWait(g: JGraph): string | null {
  const isWait = (id: string) => { const type = g.nodes.find(n => n.id === id)?.type || ''; return type !== 'wait.window' && getNodeType(type)?.kind === 'wait' }
  const adj = new Map<string, string[]>()
  for (const e of g.edges) if (!isWait(e.source) && !isWait(e.target)) adj.set(e.source, [...(adj.get(e.source) || []), e.target])
  const state = new Map<string, 1 | 2>()
  let culprit: string | null = null
  const visit = (id: string): boolean => {
    state.set(id, 1)
    for (const t of adj.get(id) || []) {
      const st = state.get(t)
      if (st === 1) { culprit = t; return true }
      if (!st && visit(t)) return true
    }
    state.set(id, 2)
    return false
  }
  for (const nd of g.nodes) if (!state.get(nd.id) && visit(nd.id)) return culprit
  return null
}

/**
 * Errors block publishing; warnings are shown on the canvas.
 *   errors: no_trigger, many_triggers, unknown_type, config (per node: <code>),
 *           bad_handle, duplicate_output, loop_without_wait, trigger_has_input, empty
 *   warnings: unreachable, open_output (a branch output with no next step ends the journey there),
 *             adapter (node implemented by another area, skipped until it is connected),
 *             template_needs_official (WhatsApp template on a QR number, `templates: false`: the step will fail),
 *             outside_window (`official`: a free-form message to somebody who has not written yet),
 *             paused_target (the sequence or automation flow is switched off: the step does nothing)
 */
export function validateGraph(g: JGraph, opts: GraphFacts = {}): GraphCheck {
  const errors: GraphIssue[] = []
  const warnings: GraphIssue[] = []
  if (!g.nodes.length) return { errors: [{ code: 'empty' }], warnings }
  const triggers = g.nodes.filter(x => getNodeType(x.type)?.kind === 'trigger')
  if (!triggers.length) errors.push({ code: 'no_trigger' })
  if (triggers.length > 1) triggers.slice(1).forEach(t => errors.push({ code: 'many_triggers', nodeId: t.id }))

  const cold = opts.official ? beforeAnyReply(g) : null
  for (const nd of g.nodes) {
    const def = getNodeType(nd.type)
    if (!def) { errors.push({ code: 'unknown_type', nodeId: nd.id }); continue }
    for (const c of def.validate(nd.config)) errors.push({ code: c, nodeId: nd.id })
    if (def.adapter && opts.availableAdapters && !opts.availableAdapters.has(def.adapter)) warnings.push({ code: 'adapter', nodeId: nd.id })
    if (nd.type === 'act.wa_template' && opts.templates === false) warnings.push({ code: 'template_needs_official', nodeId: nd.id })
    if (cold?.has(nd.id) && (nd.type === 'act.wa_text' || nd.type === 'act.wa_products')) warnings.push({ code: 'outside_window', nodeId: nd.id })
    if (opts.paused?.has(String((nd.type === 'act.sequence' ? nd.config.sequence_id : nd.type === 'act.run_flow' && nd.config.flow_id) || ''))) warnings.push({ code: 'paused_target', nodeId: nd.id })
    if (opts.stages && (nd.type === 'trigger.deal_stage' || nd.type === 'act.create_deal') && nd.config.stage_id) {
      const home = opts.stages.get(String(nd.config.stage_id))
      if (!home || (nd.config.pipeline_id && nd.config.pipeline_id !== home)) errors.push({ code: 'stage_other_pipeline', nodeId: nd.id })
    }
    const outs = def.outputs(nd.config)
    const used = new Set<string>()
    for (const e of g.edges.filter(x => x.source === nd.id)) {
      const h = edgeHandle(e)
      if (!outs.includes(h)) errors.push({ code: 'bad_handle', nodeId: nd.id, edgeId: e.id })
      else if (used.has(h)) errors.push({ code: 'duplicate_output', nodeId: nd.id, edgeId: e.id })
      used.add(h)
    }
    // A branch with an unconnected path is worth a look; a last step simply ends the journey.
    if (outs.length > 1 && outs.some(h => !used.has(h))) warnings.push({ code: 'open_output', nodeId: nd.id })
    if (def.kind === 'trigger' && g.edges.some(e => e.target === nd.id)) errors.push({ code: 'trigger_has_input', nodeId: nd.id })
  }
  if (triggers[0]) {
    if (!g.edges.some(e => e.source === triggers[0].id)) errors.push({ code: 'trigger_unconnected', nodeId: triggers[0].id })
    const r = reachable(g, triggers[0].id)
    for (const nd of g.nodes) {
      const kind = getNodeType(nd.type)?.kind
      // Goals are checked on every step, whether or not an edge leads to them.
      if (!r.has(nd.id) && kind !== 'goal' && kind !== 'trigger') warnings.push({ code: 'unreachable', nodeId: nd.id })
    }
  }
  const loop = hasLoopWithoutWait(g)
  if (loop) errors.push({ code: 'loop_without_wait', nodeId: loop })
  // One open-output warning per node is enough.
  const seen = new Set<string>()
  return { errors, warnings: warnings.filter(w => { const k = `${w.code}:${w.nodeId}`; if (seen.has(k)) return false; seen.add(k); return true }) }
}

/** Short summary of a graph for lists: counts by kind. */
export function graphSummary(g: JGraph): { steps: number; messages: number; waits: number; branches: number } {
  let messages = 0, waits = 0, branches = 0
  for (const nd of g.nodes) {
    const d = getNodeType(nd.type)
    if (d?.sends) messages++
    if (d?.kind === 'wait') waits++
    if (d?.kind === 'condition') branches++
  }
  return { steps: g.nodes.length, messages, waits, branches }
}
