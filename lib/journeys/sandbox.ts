// Sandbox / test mode (#125) — run a journey, an automation flow or a chatbot
// against a simulated contact. Nothing is sent and nothing is written: every
// side effect is simulated and shown in the transcript and trace. Time is
// virtual, so waits can be fast-forwarded.
//
//   - Journeys run through the real interpreter (lib/journeys/interpreter.ts)
//     with simulated effects — the exact logic the live runtime runs.
//   - Automation flows and chatbots use their engines' own exported rules
//     (trigger matching, conditions, buttons, {{variables}}, delays) and
//     mirror the engines' step order (lib/automation-engine runNodes,
//     lib/chatbot-engine executeNode / continueFlow).
//
// A run is a pure function of (target, contact, script): the UI replays the
// script to show the state after any step ("step-by-step"), and saved test
// cases are the same script plus assertions.
import { automationTriggerMatches } from '@/lib/automation-engine'
import {
  buttonEdge, conditionEdge, evaluateCondition, firstEdge, flowTriggerKind, flowTriggerMatches, matchButton, nodeMessageText, renderFlowText,
} from '@/lib/chatbot-engine'
import { delayNodeMs } from '@/lib/bot-jobs'
import { personalize } from '@/lib/campaign-templates'
import { sendWindow, type SendRules } from '@/lib/number-health/send-window'
import { countryOfPhone } from '@/lib/number-health/countries'
import { safeTz } from '@/lib/number-health/send-window'
import { advance, compareField, fieldValue, newEnrolmentState, type ActionOutcome, type Effects, type EnrolmentState, type JourneyEventType, type TraceEntry } from './interpreter'
import { capDecision } from './caps'
import { getNodeType } from './registry'
import type { ContactSnap, EnrolmentStatus, JGraph, JourneyAccountSettings } from './types'

export const MAX_SCRIPT_STEPS = 60

export type ScriptStep =
  | { kind: 'reply'; text: string }
  | { kind: 'event'; event: JourneyEventType; name?: string; tag?: string }
  /** Fast-forward the virtual clock. */
  | { kind: 'wait'; minutes: number }
  /** Fast-forward to the next scheduled moment (end of the current wait). */
  | { kind: 'skip_wait' }

export interface SimContact {
  name: string; phone: string; email: string
  tags: string[]; lifecycle_stage: string; lead_score: number
  fields: Record<string, string>
  /** Segment ids the simulated contact belongs to. */
  segments: string[]
  opted_out: boolean
}

export const DEFAULT_SIM_CONTACT: SimContact = {
  name: '', phone: '', email: '', tags: [], lifecycle_stage: 'lead', lead_score: 0, fields: {}, segments: [], opted_out: false,
}

export interface SimMessage {
  dir: 'in' | 'out' | 'system'
  text: string
  at: number
  nodeId?: string | null
  /** out: whatsapp · template · products · email · sms · instagram; system: what would have happened. */
  channel?: string
  /** system messages: a code for the UI (task, deal, webhook, handoff, flow, tag, field, lifecycle, sequence, skipped, deferred). */
  code?: string
  detail?: Record<string, unknown>
}

export interface SimStep {
  index: number
  at: number
  input: ScriptStep | { kind: 'start' }
  messages: SimMessage[]
  trace: TraceEntry[]
  status: string
  node: string | null
  waitUntil: number | null
  vars: Record<string, unknown>
  contact: SimContact
}

export interface SimResult {
  steps: SimStep[]
  transcript: SimMessage[]
  status: string
  reached: string[]
  contact: SimContact
  vars: Record<string, unknown>
  /** Why the run did not start (no trigger match, empty flow…). */
  note?: string
}

export interface SimOptions {
  /** Virtual start time (ms epoch). */
  startAt: number
  /** Journeys: apply the account's frequency caps / quiet hours like the live runtime. */
  account?: JourneyAccountSettings | null
  rules?: SendRules | null
  /** Names for product ids (products step). */
  products?: Record<string, string>
  /** Journeys: values the trigger provides (order total, form fields…). */
  triggerVars?: Record<string, unknown>
}

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T

export function sanitizeSimContact(raw: unknown): SimContact {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const s = (v: unknown, n: number) => (typeof v === 'string' ? v.trim().slice(0, n) : '')
  const fields: Record<string, string> = {}
  if (r.fields && typeof r.fields === 'object') for (const [k, v] of Object.entries(r.fields as Record<string, unknown>).slice(0, 30)) if (/^[A-Za-z0-9_.-]{1,64}$/.test(k)) fields[k] = s(v, 500)
  return {
    name: s(r.name, 80), phone: s(r.phone, 20).replace(/[^0-9]/g, '') || '15550000000', email: s(r.email, 200),
    tags: Array.isArray(r.tags) ? Array.from(new Set(r.tags.map(t => s(t, 60)).filter(Boolean))).slice(0, 30) : [],
    lifecycle_stage: ['lead', 'qualified', 'customer', 'repeat', 'vip', 'at_risk'].includes(String(r.lifecycle_stage)) ? String(r.lifecycle_stage) : 'lead',
    lead_score: Math.max(0, Math.min(100, Math.round(Number(r.lead_score) || 0))),
    fields, segments: Array.isArray(r.segments) ? r.segments.map(x => s(x, 40)).filter(Boolean).slice(0, 50) : [],
    opted_out: r.opted_out === true,
  }
}

export function sanitizeScript(raw: unknown): ScriptStep[] | null {
  if (!Array.isArray(raw) || raw.length > MAX_SCRIPT_STEPS) return null
  const out: ScriptStep[] = []
  const EVENTS = ['reply', 'order_paid', 'deal_won', 'tag_added', 'api_event', 'form_submitted']
  for (const x of raw) {
    const o = (x || {}) as Record<string, unknown>
    if (o.kind === 'reply') out.push({ kind: 'reply', text: String(o.text ?? '').slice(0, 2000) })
    else if (o.kind === 'wait') { const m = Math.round(Number(o.minutes)); if (!(m > 0 && m <= 60 * 24 * 400)) return null; out.push({ kind: 'wait', minutes: m }) }
    else if (o.kind === 'skip_wait') out.push({ kind: 'skip_wait' })
    else if (o.kind === 'event' && EVENTS.includes(String(o.event))) out.push({ kind: 'event', event: o.event as JourneyEventType, ...(o.name ? { name: String(o.name).slice(0, 64) } : {}), ...(o.tag ? { tag: String(o.tag).slice(0, 60) } : {}) })
    else return null
  }
  return out
}

const snapOf = (c: SimContact): ContactSnap => ({
  id: 'sandbox-contact', phone: c.phone, name: c.name || null, email: c.email || null, tags: c.tags, lifecycle_stage: c.lifecycle_stage,
  lead_score: c.lead_score, variables: { ...c.fields }, opted_out: c.opted_out,
})
const fromSnap = (s: ContactSnap, base: SimContact): SimContact => ({
  ...base, name: s.name || '', email: s.email || '', tags: [...s.tags], lifecycle_stage: s.lifecycle_stage || 'lead',
  fields: Object.fromEntries(Object.entries(s.variables || {}).map(([k, v]) => [k, String(v ?? '')])),
})

// ── Journeys ─────────────────────────────────────────────────────────────────

export async function simulateJourney(graph: JGraph, contactIn: SimContact, script: ScriptStep[], opts: SimOptions): Promise<SimResult> {
  let clock = opts.startAt
  const contact = snapOf(contactIn)
  const transcript: SimMessage[] = []
  const sendTimes: number[] = []
  const events: Array<{ type: string; at: number; tag?: string }> = []
  let pending: SimMessage[] = []
  const say = (m: Omit<SimMessage, 'at'>) => { const msg = { ...m, at: clock }; pending.push(msg); transcript.push(msg) }

  const effects: Effects = {
    async action({ node, config }): Promise<ActionOutcome> {
      const def = getNodeType(node.type)
      if (def?.sends) {
        if (contact.opted_out) return { status: 'skipped', reason: 'opted_out' }
        if (opts.account) {
          const cap = capDecision(sendTimes, clock, { perDay: opts.account.max_sends_contact_day, perWeek: opts.account.max_sends_contact_week })
          if (!cap.ok) return { status: 'deferred', until: cap.until, reason: cap.reason }
          if (opts.account.respect_quiet_hours && opts.rules) {
            const w = sendWindow(opts.rules, contact.phone, new Date(clock))
            if (!w.ok && w.notBefore) return { status: 'deferred', until: w.notBefore.getTime(), reason: w.reason || 'quiet_hours' }
          }
        }
        if (def.adapter) say({ dir: 'out', channel: def.sends, nodeId: node.id, text: String(config.text || config.body || ''), detail: config.subject ? { subject: config.subject } : undefined })
        else if (node.type === 'act.wa_template') say({ dir: 'out', channel: 'template', nodeId: node.id, text: (Array.isArray(config.params) ? config.params.join(' · ') : '') || String(config.name || ''), detail: { template: config.name, language: config.language } })
        else if (node.type === 'act.wa_products') {
          const ids = Array.isArray(config.product_ids) ? config.product_ids.map(String) : []
          say({ dir: 'out', channel: 'products', nodeId: node.id, text: [String(config.text || ''), ...ids.map(id => `• ${opts.products?.[id] || id}`)].filter(Boolean).join('\n') })
        } else say({ dir: 'out', channel: 'whatsapp', nodeId: node.id, text: String(config.text || '') })
        sendTimes.push(clock)
        return { status: 'done' }
      }
      switch (node.type) {
        case 'act.add_tag': if (!contact.tags.includes(String(config.tag))) contact.tags.push(String(config.tag)); say({ dir: 'system', code: 'tag_added', nodeId: node.id, text: String(config.tag) }); break
        case 'act.remove_tag': contact.tags = contact.tags.filter(t => t !== String(config.tag)); say({ dir: 'system', code: 'tag_removed', nodeId: node.id, text: String(config.tag) }); break
        case 'act.set_lifecycle': contact.lifecycle_stage = String(config.stage); say({ dir: 'system', code: 'lifecycle', nodeId: node.id, text: String(config.stage) }); break
        case 'act.update_field': {
          const f = String(config.field || '')
          if (f === 'name') contact.name = String(config.value || '') || null
          else if (f === 'email') contact.email = String(config.value || '') || null
          else if (f.startsWith('var.')) contact.variables = { ...contact.variables, [f.slice(4)]: String(config.value || '') }
          say({ dir: 'system', code: 'field', nodeId: node.id, text: `${f.replace(/^var\./, '')} = ${String(config.value || '')}` })
          break
        }
        case 'act.create_task': say({ dir: 'system', code: 'task', nodeId: node.id, text: String(config.title || '') }); break
        case 'act.create_deal': say({ dir: 'system', code: 'deal', nodeId: node.id, text: String(config.title || '') }); break
        case 'act.webhook': say({ dir: 'system', code: 'webhook', nodeId: node.id, text: String(config.url || '') }); break
        case 'act.handoff': say({ dir: 'system', code: 'handoff', nodeId: node.id, text: String(config.to || 'human') }); break
        case 'act.sequence': say({ dir: 'system', code: 'sequence', nodeId: node.id, text: String(config.sequence_id || '') }); break
        case 'act.run_flow': say({ dir: 'system', code: 'flow', nodeId: node.id, text: String(config.flow_id || '') }); break
        default: say({ dir: 'system', code: 'action', nodeId: node.id, text: node.type })
      }
      return { status: 'done' }
    },
    async inSegment(segmentId) { return contactIn.segments.includes(segmentId) },
    async goalMet(goal, c, since) {
      const kind = String(goal.goal || '')
      if (kind === 'tag') return c.tags.some(t => t.toLowerCase() === String(goal.value || '').toLowerCase())
      if (kind === 'lifecycle') return c.lifecycle_stage === String(goal.value || '')
      if (kind === 'field') return compareField(fieldValue(c, {}, String(goal.field || '')), String(goal.op || 'is_set'), goal.value)
      const map: Record<string, string> = { order_paid: 'order_paid', deal_won: 'deal_won', replied: 'reply' }
      return events.some(e => e.type === map[kind] && e.at >= since)
    },
    async eventSince(key, c, since) {
      if (key === 'order_paid' || key === 'deal_won') return events.some(e => e.type === key && e.at >= since)
      if (key.startsWith('tag:')) return c.tags.some(t => t.toLowerCase() === key.slice(4))
      return false
    },
  }

  const env = {
    graph, contact, effects, personalize, seed: 'sandbox', now: () => clock,
    tz: safeTz(countryOfPhone(contact.phone)?.tz || 'UTC'),
  }
  const steps: SimStep[] = []
  const reached = new Set<string>()
  let state: EnrolmentState = newEnrolmentState(graph, opts.triggerVars || {}, clock)
  const record = (index: number, input: SimStep['input'], trace: TraceEntry[]) => {
    trace.filter(t => t.kind === 'enter' && t.nodeId).forEach(t => reached.add(t.nodeId!))
    // Deferred sends and skipped steps show in the chat as notes.
    for (const t of trace) {
      if (t.kind === 'deferred') transcript.push({ dir: 'system', code: 'deferred', at: t.at, nodeId: t.nodeId, text: String(t.detail?.reason || ''), detail: t.detail })
      if (t.kind === 'skipped') transcript.push({ dir: 'system', code: 'skipped', at: t.at, nodeId: t.nodeId, text: String(t.detail?.reason || ''), detail: t.detail })
    }
    steps.push({ index, at: clock, input, messages: pending, trace, status: state.status, node: state.node, waitUntil: state.waitUntil, vars: clone(state.vars), contact: fromSnap(contact, contactIn) })
    pending = []
  }
  if (!state.node) return { steps, transcript, status: 'failed', reached: [], contact: contactIn, vars: {}, note: 'no_trigger' }

  let r = await advance(env, state, { kind: 'start' })
  state = r.state
  record(0, { kind: 'start' }, r.trace)

  const tickDue = async (): Promise<TraceEntry[]> => {
    const all: TraceEntry[] = []
    for (let i = 0; i < 25 && (state.status === 'waiting' || state.status === 'active'); i++) {
      if (state.waitUntil !== null && state.waitUntil > clock) {
        // Polled events / goals still get a look.
        const x = await advance(env, state, { kind: 'tick' })
        state = x.state; all.push(...x.trace)
        break
      }
      const x = await advance(env, state, { kind: 'tick' })
      state = x.state; all.push(...x.trace)
      if (!x.trace.length) break
    }
    return all
  }

  for (let i = 0; i < script.length && i < MAX_SCRIPT_STEPS; i++) {
    const step = script[i]
    let trace: TraceEntry[] = []
    if (step.kind === 'wait') { clock += step.minutes * 60_000; trace = await tickDue() }
    else if (step.kind === 'skip_wait') { if (state.waitUntil !== null && state.waitUntil > clock) clock = state.waitUntil; trace = await tickDue() }
    else if (step.kind === 'reply') {
      transcript.push({ dir: 'in', text: step.text, at: clock })
      events.push({ type: 'reply', at: clock })
      r = await advance(env, state, { kind: 'event', event: { type: 'reply', text: step.text } })
      state = r.state; trace = r.trace
    } else {
      events.push({ type: step.event, at: clock, tag: step.tag })
      if (step.event === 'tag_added' && step.tag && !contact.tags.includes(step.tag)) contact.tags.push(step.tag)
      transcript.push({ dir: 'system', code: `event_${step.event}`, at: clock, text: step.name || step.tag || '' })
      r = await advance(env, state, { kind: 'event', event: { type: step.event, name: step.name, tag: step.tag } })
      state = r.state; trace = r.trace
    }
    clock += 1000 // keep steps ordered in time
    record(i + 1, step, trace)
  }
  return { steps, transcript, status: state.status, reached: Array.from(reached), contact: fromSnap(contact, contactIn), vars: clone(state.vars) }
}

// ── Automation flows (lib/automation-engine) ─────────────────────────────────

interface AutomationFlowLike { id?: string; trigger_type?: string | null; trigger_value?: string | null; nodes?: unknown }

export function simulateAutomation(flow: AutomationFlowLike, contactIn: SimContact, script: ScriptStep[], opts: SimOptions): SimResult {
  let clock = opts.startAt
  const contact = clone(contactIn)
  const transcript: SimMessage[] = []
  const steps: SimStep[] = []
  const reached = new Set<string>()
  const nodes = (Array.isArray(flow.nodes) ? flow.nodes : []).slice(0, 50) as Array<{ id?: string; type: string; data?: Record<string, string> }>
  const fill = (t: string) => personalize(t, { name: contact.name || null, phone: contact.phone, variables: contact.fields }).trim()
  let status = 'waiting'

  const run = (trigger: 'message' | 'opt_in', message: string): { messages: SimMessage[]; trace: TraceEntry[] } => {
    const messages: SimMessage[] = []
    const trace: TraceEntry[] = []
    if (!automationTriggerMatches(flow, trigger, message)) { trace.push({ at: clock, nodeId: null, kind: 'skipped', detail: { reason: 'trigger_not_matched' } }); return { messages, trace } }
    let replies = 0
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i]
      const id = n.id || `#${i + 1}`
      reached.add(id)
      trace.push({ at: clock, nodeId: id, kind: 'enter', detail: { type: n.type } })
      if (n.type === 'end') { trace.push({ at: clock, nodeId: id, kind: 'exit' }); break }
      if (n.type === 'send_message' && n.data?.text) {
        if (replies >= 5) { trace.push({ at: clock, nodeId: id, kind: 'skipped', detail: { reason: 'max_replies_per_run' } }); break }
        const text = fill(n.data.text)
        if (!text) continue
        if (contact.opted_out) { trace.push({ at: clock, nodeId: id, kind: 'skipped', detail: { reason: 'opted_out' } }); break }
        const m: SimMessage = { dir: 'out', channel: 'whatsapp', text, at: clock, nodeId: id }
        messages.push(m); transcript.push(m); replies++
        trace.push({ at: clock, nodeId: id, kind: 'action' })
      } else if (n.type === 'delay') {
        const ms = delayNodeMs(n.data?.seconds, 0)
        clock += ms
        trace.push({ at: clock, nodeId: id, kind: 'wait', detail: { seconds: ms / 1000 } })
      } else if (n.type === 'tag_contact' && n.data?.tag) {
        if (!contact.tags.includes(n.data.tag)) contact.tags.push(n.data.tag)
        const m: SimMessage = { dir: 'system', code: 'tag_added', text: n.data.tag, at: clock, nodeId: id }
        messages.push(m); transcript.push(m)
      } else {
        // 'condition' nodes are not evaluated by the flows engine: they pass through.
        trace.push({ at: clock, nodeId: id, kind: 'branch', detail: { passthrough: true } })
      }
    }
    status = 'completed'
    return { messages, trace }
  }

  // Opt-in flows run when the contact subscribes: the sandbox starts there.
  const first = flow.trigger_type === 'opt_in' ? run('opt_in', '') : { messages: [], trace: [] }
  steps.push({ index: 0, at: clock, input: { kind: 'start' }, messages: first.messages, trace: first.trace, status, node: null, waitUntil: null, vars: {}, contact: clone(contact) })
  for (let i = 0; i < script.length && i < MAX_SCRIPT_STEPS; i++) {
    const step = script[i]
    let out = { messages: [] as SimMessage[], trace: [] as TraceEntry[] }
    if (step.kind === 'reply') {
      transcript.push({ dir: 'in', text: step.text, at: clock })
      out = run('message', step.text)
    } else if (step.kind === 'wait') clock += step.minutes * 60_000
    else if (step.kind === 'event' && step.event === 'tag_added' && step.tag && !contact.tags.includes(step.tag)) contact.tags.push(step.tag)
    clock += 1000
    steps.push({ index: i + 1, at: clock, input: step, messages: out.messages, trace: out.trace, status, node: null, waitUntil: null, vars: {}, contact: clone(contact) })
  }
  return { steps, transcript, status, reached: Array.from(reached), contact, vars: {} }
}

// ── Chatbots (lib/chatbot-engine) ────────────────────────────────────────────

interface ChatbotFlowLike { id?: string; trigger_type?: string | null; trigger_keywords?: string[] | null; nodes?: unknown; edges?: unknown }
type CNode = { id: string; type: string; data: Record<string, unknown> }
type CEdge = { id: string; source: string; target: string; label?: string }

export function simulateChatbot(flow: ChatbotFlowLike, contactIn: SimContact, script: ScriptStep[], opts: SimOptions): SimResult {
  let clock = opts.startAt
  const contact = clone(contactIn)
  const transcript: SimMessage[] = []
  const steps: SimStep[] = []
  const reached = new Set<string>()
  const nodes = (Array.isArray(flow.nodes) ? flow.nodes : []) as CNode[]
  const edges = (Array.isArray(flow.edges) ? flow.edges : []) as CEdge[]
  let session: { node: string; vars: Record<string, unknown> } | null = null
  let inbound = 0
  let status = 'waiting'
  let messages: SimMessage[] = []
  let trace: TraceEntry[] = []
  const byId = (id?: string) => nodes.find(n => n.id === id)
  const send = (n: CNode) => {
    const raw = nodeMessageText(n as { type: string; data: Record<string, unknown> })
    if (!raw.trim() || !session) return false
    if (contact.opted_out) { trace.push({ at: clock, nodeId: n.id, kind: 'skipped', detail: { reason: 'opted_out' } }); return false }
    const m: SimMessage = { dir: 'out', channel: 'whatsapp', text: renderFlowText(raw, session.vars), at: clock, nodeId: n.id }
    messages.push(m); transcript.push(m)
    return true
  }
  const end = (s: string) => { session = null; status = s }

  const exec = (n: CNode | undefined, run: { steps: number; visited: Set<string> }): void => {
    if (!n || !session) { end('completed'); return }
    run.steps++
    if (run.steps > 25 || run.visited.has(n.id)) { trace.push({ at: clock, nodeId: n.id, kind: 'error', detail: { reason: 'loop' } }); end('failed'); return }
    run.visited.add(n.id)
    session.node = n.id
    reached.add(n.id)
    trace.push({ at: clock, nodeId: n.id, kind: 'enter', detail: { type: n.type } })
    const next = () => { const e = firstEdge(edges, n.id); exec(e ? byId(e.target) : undefined, run) }
    switch (n.type) {
      case 'start': {
        const e = firstEdge(edges, n.id)
        if (!e) { const others = nodes.filter(x => x.id !== n.id); if (others.length === 1) return exec(others[0], run); end('completed'); return }
        return next()
      }
      case 'message': send(n); return next()
      case 'question': case 'buttons': send(n); status = 'waiting'; trace.push({ at: clock, nodeId: n.id, kind: 'wait', detail: { event: 'reply' } }); return
      case 'delay': {
        const ms = delayNodeMs(n.data.seconds, 1)
        clock += ms
        trace.push({ at: clock, nodeId: n.id, kind: 'wait', detail: { seconds: ms / 1000 } })
        return next()
      }
      case 'condition': {
        const result = evaluateCondition(n.data, session.vars)
        trace.push({ at: clock, nodeId: n.id, kind: 'branch', detail: { output: result ? 'true' : 'false' } })
        const e = conditionEdge(edges, n.id, result)
        return exec(e ? byId(e.target) : undefined, run)
      }
      case 'tag': {
        for (const t of (n.data.tags as string[]) || []) if (!contact.tags.includes(t)) contact.tags.push(t)
        const m: SimMessage = { dir: 'system', code: 'tag_added', text: ((n.data.tags as string[]) || []).join(', '), at: clock, nodeId: n.id }
        messages.push(m); transcript.push(m)
        return next()
      }
      case 'assign': {
        const m: SimMessage = { dir: 'system', code: 'handoff', text: 'human', at: clock, nodeId: n.id }
        messages.push(m); transcript.push(m)
        return next()
      }
      case 'end': send(n); trace.push({ at: clock, nodeId: n.id, kind: 'exit' }); end('completed'); return
      default: return next()
    }
  }

  const onMessage = (text: string) => {
    inbound++
    if (session) {
      const cur = byId(session.node)
      if (!cur) { end('completed'); return }
      const run = { steps: 0, visited: new Set<string>() }
      if (cur.type === 'question') {
        const v = (cur.data.variable as string) || 'answer'
        session.vars = { ...session.vars, [v]: text }
        const e = firstEdge(edges, cur.id)
        if (!e) { end('completed'); return }
        return exec(byId(e.target), run)
      }
      if (cur.type === 'buttons') {
        const buttons = (cur.data.buttons as Array<{ id: string; text: string }>) || []
        const matched = matchButton(buttons, text)
        trace.push({ at: clock, nodeId: cur.id, kind: 'branch', detail: { output: matched?.text || null } })
        const e = buttonEdge(edges, cur.id, matched)
        const target = e ? byId(e.target) : undefined
        if (target) return exec(target, run)
        send(cur) // re-send the buttons
        return
      }
      const e = firstEdge(edges, cur.id)
      if (e) return exec(byId(e.target), run)
      end('completed')
      return
    }
    const kind = flowTriggerKind(flow)
    const ok = kind === 'first_message' ? flowTriggerMatches(flow, text, inbound === 1) : flowTriggerMatches(flow, text)
    if (!ok) { trace.push({ at: clock, nodeId: null, kind: 'skipped', detail: { reason: 'trigger_not_matched' } }); return }
    const start = nodes.find(n => n.type === 'start') || nodes[0]
    if (!start) { trace.push({ at: clock, nodeId: null, kind: 'skipped', detail: { reason: 'empty_flow' } }); return }
    session = { node: start.id, vars: { name: contact.name || contact.phone, phone: contact.phone } }
    status = 'active'
    exec(start, { steps: 0, visited: new Set<string>() })
  }

  steps.push({ index: 0, at: clock, input: { kind: 'start' }, messages: [], trace: [], status, node: null, waitUntil: null, vars: {}, contact: clone(contact) })
  for (let i = 0; i < script.length && i < MAX_SCRIPT_STEPS; i++) {
    const step = script[i]
    messages = []; trace = []
    if (step.kind === 'reply') { transcript.push({ dir: 'in', text: step.text, at: clock }); onMessage(step.text) }
    else if (step.kind === 'wait') clock += step.minutes * 60_000
    clock += 1000
    const s = session as { node: string; vars: Record<string, unknown> } | null
    steps.push({ index: i + 1, at: clock, input: step, messages, trace, status, node: s?.node || null, waitUntil: null, vars: s ? clone(s.vars) : {}, contact: clone(contact) })
  }
  const last = session as { node: string; vars: Record<string, unknown> } | null
  return { steps, transcript, status, reached: Array.from(reached), contact, vars: last ? clone(last.vars) : {} }
}

// ── Assertions (saved test cases) ────────────────────────────────────────────

export type Assertion =
  | { type: 'message_contains'; value: string }
  | { type: 'no_message_contains'; value: string }
  | { type: 'reached_node'; value: string }
  | { type: 'not_reached_node'; value: string }
  | { type: 'status'; value: EnrolmentStatus | string }
  | { type: 'has_tag'; value: string }
  | { type: 'not_tag'; value: string }
  | { type: 'field_equals'; key: string; value: string }
  | { type: 'messages_at_least'; value: number }
  | { type: 'messages_at_most'; value: number }

export const ASSERTION_TYPES = ['message_contains', 'no_message_contains', 'reached_node', 'not_reached_node', 'status', 'has_tag', 'not_tag', 'field_equals', 'messages_at_least', 'messages_at_most'] as const

export function sanitizeAssertions(raw: unknown): Assertion[] | null {
  if (!Array.isArray(raw) || raw.length > 30) return null
  const out: Assertion[] = []
  for (const x of raw) {
    const o = (x || {}) as Record<string, unknown>
    const t = String(o.type)
    if (!(ASSERTION_TYPES as readonly string[]).includes(t)) return null
    if (t === 'messages_at_least' || t === 'messages_at_most') { const n = Math.round(Number(o.value)); if (!(n >= 0 && n <= 500)) return null; out.push({ type: t, value: n }) }
    else if (t === 'field_equals') out.push({ type: t, key: String(o.key || '').slice(0, 64), value: String(o.value ?? '').slice(0, 500) })
    else out.push({ type: t, value: String(o.value ?? '').slice(0, 500) } as Assertion)
  }
  return out
}

export function checkAssertions(r: SimResult, list: Assertion[]): Array<{ assertion: Assertion; passed: boolean; actual?: string }> {
  const outs = r.transcript.filter(m => m.dir === 'out')
  const lc = (s: string) => s.toLowerCase()
  return list.map(a => {
    switch (a.type) {
      case 'message_contains': return { assertion: a, passed: outs.some(m => lc(m.text).includes(lc(a.value))) }
      case 'no_message_contains': return { assertion: a, passed: !outs.some(m => lc(m.text).includes(lc(a.value))) }
      case 'reached_node': return { assertion: a, passed: r.reached.includes(a.value) }
      case 'not_reached_node': return { assertion: a, passed: !r.reached.includes(a.value) }
      case 'status': return { assertion: a, passed: r.status === a.value, actual: r.status }
      case 'has_tag': return { assertion: a, passed: r.contact.tags.some(t => lc(t) === lc(a.value)), actual: r.contact.tags.join(', ') }
      case 'not_tag': return { assertion: a, passed: !r.contact.tags.some(t => lc(t) === lc(a.value)), actual: r.contact.tags.join(', ') }
      case 'field_equals': {
        const v = a.key === 'name' ? r.contact.name : a.key === 'email' ? r.contact.email : a.key === 'lifecycle_stage' ? r.contact.lifecycle_stage : r.contact.fields[a.key] ?? String(r.vars[a.key] ?? '')
        return { assertion: a, passed: String(v ?? '') === a.value, actual: String(v ?? '') }
      }
      case 'messages_at_least': return { assertion: a, passed: outs.length >= a.value, actual: String(outs.length) }
      case 'messages_at_most': return { assertion: a, passed: outs.length <= a.value, actual: String(outs.length) }
    }
  })
}
