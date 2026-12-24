// CRM journeys — the step interpreter (pure: no database, no clock, no network).
//
// One function, advance(), moves an enrolment through its journey version until
// it has to wait (a wait node, a deferred send) or finishes. Everything with a
// side effect — sending, CRM writes, segment / goal lookups — goes through the
// injected `effects`, and time comes from `now()`. The live runtime
// (lib/journeys/runtime.ts) passes real effects and the wall clock; the sandbox
// (lib/journeys/sandbox) passes simulated effects and a virtual clock that can
// be fast-forwarded. Both therefore execute exactly the same journey logic.
import { anyKeywordMatches, normalizeText, splitList, toLatinDigits } from '@/lib/bot-text'
import { inWindow, localClock, toMinutes } from '@/lib/number-health/send-window'
import { abVariants, durationMs, getNodeType, MAX_WAIT_MS } from './registry'
import { goalNodes, nextNode } from './graph'
import type { ContactSnap, EnrolmentStatus, JGraph, JNode, NodeConfig } from './types'

export const MAX_STEPS_PER_ADVANCE = 60
export const MAX_PATH = 300
const RETRY_MS = 5 * 60_000

export interface EnrolmentState {
  node: string | null
  status: EnrolmentStatus
  vars: Record<string, unknown>
  path: string[]
  /** ms epoch */
  waitUntil: number | null
  waitEvent: string | null
  waitingSince: number | null
  steps: number
  error?: string | null
}

export type JourneyEventType = 'reply' | 'order_paid' | 'deal_won' | 'tag_added' | 'api_event' | 'form_submitted'
export interface JourneyEvent {
  type: JourneyEventType
  /** api_event name */
  name?: string
  /** reply text */
  text?: string
  tag?: string
  data?: Record<string, unknown>
}

export type StepInput = { kind: 'start' } | { kind: 'tick' } | { kind: 'event'; event: JourneyEvent }

export type ActionOutcome =
  | { status: 'done'; detail?: Record<string, unknown> }
  /** Not now (quiet hours, frequency cap, held up past the sending hours): the node runs again at `until`. */
  | { status: 'deferred'; until: number; reason: string }
  /** Not done but the journey continues (channel not connected, budget reached, opted out). */
  | { status: 'skipped'; reason: string; detail?: Record<string, unknown> }
  /** Error; the journey continues (counted as failed on the node). */
  | { status: 'failed'; reason: string; detail?: Record<string, unknown> }

export interface ActionRequest {
  node: JNode
  /** Config with {{placeholders}} already filled in. */
  config: NodeConfig
  contact: ContactSnap
  vars: Record<string, unknown>
}

export interface Effects {
  action(req: ActionRequest): Promise<ActionOutcome>
  inSegment(segmentId: string, contact: ContactSnap): Promise<boolean>
  /** Goal condition met since `since` (ms epoch)? (tag / lifecycle / field are current state.) */
  goalMet(goal: NodeConfig, contact: ContactSnap, since: number): Promise<boolean>
  /** Did the event happen since `since`? Its text / data when they were kept. */
  eventSince(waitKey: string, contact: ContactSnap, since: number): Promise<boolean | Pick<JourneyEvent, 'text' | 'data'>>
}
// Look-ups (inSegment, goalMet, eventSince) throw when they cannot tell: the contact is asked about again, never sent down a guess.

export interface TraceEntry {
  at: number
  nodeId: string | null
  kind: 'enter' | 'wait' | 'resume' | 'branch' | 'action' | 'deferred' | 'skipped' | 'failed' | 'goal' | 'exit' | 'complete' | 'error'
  detail?: Record<string, unknown>
}

export interface RunEnv {
  graph: JGraph
  contact: ContactSnap
  now: () => number
  effects: Effects
  /** Fill {{placeholders}} (lib/campaign-templates personalize). */
  personalize: (text: string, c: { name: string | null; phone: string; variables: Record<string, unknown> | null }) => string
  /** Time zone for "wait until a time window" (the contact's, from the phone number, else the account's). */
  tz: string
  /** The contact goes on long after the wait ended (paused journey, runner down): messages keep to the last time window passed. */
  heldUp?: boolean
  /** No time left to begin another step: the enrolment stays 'active' where it is and the runner goes on from there. */
  outOfTime?: () => boolean
  /** Stable seed for A/B splits (the enrolment id). */
  seed: string
}

export interface AdvanceResult {
  state: EnrolmentState
  trace: TraceEntry[]
  /** Nodes entered during this call (node stats). */
  entered: string[]
  /** Node where the enrolment failed / exited / converted (stats), if any. */
  endedAt?: string | null
  /** Action nodes whose step failed while the journey went on (stats). */
  failedNodes: string[]
}

// ── Pure helpers ────────────────────────────────────────────────────────────

/** Wait key of a "wait for event" node: reply · order_paid · deal_won · form · tag:<tag> · api:<name>. */
export function waitKey(c: NodeConfig): string {
  const ev = String(c.event || 'reply')
  if (ev === 'tag_added') return `tag:${String(c.tag || '').trim().toLowerCase()}`
  if (ev === 'api_event') return `api:${String(c.name || '').trim().toLowerCase()}`
  if (ev === 'form_submitted') return 'form'
  return ev
}

/** The wait key an event answers. */
export const eventKey = (e: JourneyEvent): string => waitKey({ event: e.type, tag: e.tag, name: e.name })
export const eventMatchesKey = (key: string, e: JourneyEvent): boolean => key === eventKey(e)

const hasTag = (c: ContactSnap, tag: string) => c.tags.some(t => String(t).trim().toLowerCase() === tag)

/** The contact's phone number; '' without one, or when WhatsApp shows only a hidden id ("…@lid"). */
export const phoneNumber = (c: Pick<ContactSnap, 'phone'>): string => (c.phone.includes('@') ? '' : c.phone)

/** FNV-1a → 0..99 */
export function bucket(seed: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < seed.length; i++) { h ^= seed.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0 }
  return h % 100
}

export function pickVariant(variants: Array<{ key: string; weight: number }>, seed: string): string | null {
  if (!variants.length) return null
  const b = bucket(seed)
  let acc = 0
  for (const v of variants) { acc += v.weight; if (b < acc) return v.key }
  return variants[variants.length - 1].key
}

export function fieldValue(contact: ContactSnap, vars: Record<string, unknown>, field: string): unknown {
  if (field === 'name') return contact.name
  if (field === 'phone') return phoneNumber(contact)
  if (field === 'email') return contact.email
  if (field === 'tags') return contact.tags
  if (field === 'lifecycle_stage') return contact.lifecycle_stage
  if (field === 'lead_score') return contact.lead_score
  if (field.startsWith('var.')) return contact.variables?.[field.slice(4)]
  if (field.startsWith('trigger.')) return ((vars.trigger || {}) as Record<string, unknown>)[field.slice(8)]
  return undefined
}

const isEmpty = (v: unknown) => v === null || v === undefined || (typeof v === 'string' && !v.trim()) || (Array.isArray(v) && !v.length)

export function compareField(value: unknown, op: string, target: unknown): boolean {
  const t = String(target ?? '').trim().toLowerCase()
  if (op === 'is_set') return !isEmpty(value)
  if (op === 'is_not_set') return isEmpty(value)
  if (Array.isArray(value)) {
    const has = value.some(v => String(v).toLowerCase() === t)
    if (op === 'equals' || op === 'contains') return has
    if (op === 'not_equals' || op === 'not_contains') return !has
    if (op === 'gt') return value.length > Number(t)
    if (op === 'lt') return value.length < Number(t)
    return false
  }
  const v = String(value ?? '').trim().toLowerCase()
  if (op === 'equals') return v === t
  if (op === 'not_equals') return v !== t
  if (op === 'contains') return !!t && v.includes(t)
  if (op === 'not_contains') return !t || !v.includes(t)
  const a = Number(toLatinDigits(v)), b = Number(toLatinDigits(t))
  if (!Number.isFinite(a) || !Number.isFinite(b) || v === '') return false
  if (op === 'gt') return a > b
  if (op === 'lt') return a < b
  return false
}

export function replyMatches(reply: string | null | undefined, op: string, value: unknown): boolean {
  // A photo or voice message is a reply too, with no text.
  if (op === 'any_reply') return typeof reply === 'string'
  const text = String(reply || '')
  if (!text.trim()) return false
  if (op === 'is_number') return /^\s*[0-9]+([.,][0-9]+)?\s*$/.test(toLatinDigits(text))
  if (op === 'equals') return normalizeText(text) === normalizeText(String(value || ''))
  if (op === 'contains') { const v = normalizeText(String(value || '')); return !!v && normalizeText(text).includes(v) }
  if (op === 'any_keyword') return anyKeywordMatches(text, splitList(String(value || '')))
  return false
}

/** First instant ≥ now inside the window (days of week + HH:MM–HH:MM, may wrap midnight) in `tz`. */
export function nextWindowStart(now: number, tz: string, days: number[], start: string, end: string): number {
  const s = toMinutes(start), e = toMinutes(end)
  const ok = (t: number) => {
    const c = localClock(new Date(t), tz)
    if (!inWindow(c.minutes, s, e)) return false
    // A window that wraps midnight belongs to the day it opened.
    const openDow = s > e && c.minutes < e ? (c.dow + 6) % 7 : c.dow
    return days.includes(openDow)
  }
  if (ok(now)) return now
  let t = Math.ceil((now + 1) / 300_000) * 300_000 // 5-minute steps
  const limit = now + 8 * 86_400_000
  while (t <= limit) { if (ok(t)) return t; t += 300_000 }
  return now + 86_400_000
}

/** When the window opens the next time: after today's if it is open now, a day later when it never closes. */
export function windowReopens(c: NodeConfig, now: number, tz: string): number {
  for (let t = now + 300_000; t <= now + 8 * 86_400_000; t += 300_000) if (windowStart(c, t, tz) > t) return windowStart(c, t, tz)
  return now + 86_400_000
}

/** Next opening of a "wait until a time window" step. */
const windowStart = (c: NodeConfig, now: number, tz: string): number =>
  nextWindowStart(now, tz, Array.isArray(c.days) ? (c.days as number[]) : [0, 1, 2, 3, 4, 5, 6], String(c.start || '10:00'), String(c.end || '18:00'))

/** Placeholders a template may use besides contact fields: trigger.<key>, last_reply. */
function renderVars(contact: ContactSnap, vars: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...(contact.variables || {}) }
  const trig = (vars.trigger || {}) as Record<string, unknown>
  for (const [k, v] of Object.entries(trig)) if (v !== null && v !== undefined && typeof v !== 'object') out[`trigger.${k}`] = v
  if (typeof vars.last_reply === 'string') out.last_reply = vars.last_reply
  if (contact.email) out.email = contact.email
  return out
}

const TEXT_KEYS = new Set(['text', 'subject', 'body', 'title', 'value', 'note'])

export function renderConfig(cfg: NodeConfig, contact: ContactSnap, vars: Record<string, unknown>, personalize: RunEnv['personalize']): NodeConfig {
  const variables = renderVars(contact, vars)
  const fill = (s: string) => personalize(s, { name: contact.name, phone: phoneNumber(contact), variables })
  const out: NodeConfig = { ...cfg }
  for (const [k, v] of Object.entries(cfg)) {
    if (TEXT_KEYS.has(k) && typeof v === 'string') out[k] = fill(v)
    if (k === 'params' && Array.isArray(v)) out[k] = v.map(p => (typeof p === 'string' ? fill(p) : p))
  }
  return out
}

export function newEnrolmentState(g: JGraph, triggerVars: Record<string, unknown> = {}, now = Date.now()): EnrolmentState {
  const trig = g.nodes.find(n => getNodeType(n.type)?.kind === 'trigger')
  return {
    node: trig?.id || null, status: 'active', vars: { trigger: triggerVars, _entered_at: now },
    path: [], waitUntil: null, waitEvent: null, waitingSince: null, steps: 0,
  }
}

// ── advance() ───────────────────────────────────────────────────────────────

export async function advance(env: RunEnv, prev: EnrolmentState, input: StepInput): Promise<AdvanceResult> {
  const { graph: g, effects } = env
  const state: EnrolmentState = { ...prev, vars: { ...prev.vars }, path: [...prev.path] }
  const trace: TraceEntry[] = []
  const entered: string[] = []
  const failedNodes: string[] = []
  const now = () => env.now()
  const log = (nodeId: string | null, kind: TraceEntry['kind'], detail?: Record<string, unknown>) => trace.push({ at: now(), nodeId, kind, ...(detail ? { detail } : {}) })
  const byId = (id: string | null) => (id ? g.nodes.find(n => n.id === id) || null : null)
  const enteredAt = Number(state.vars._entered_at) || now()
  let endedAt: string | null = null

  const finish = (status: EnrolmentStatus, nodeId: string | null, kind: TraceEntry['kind'], detail?: Record<string, unknown>): AdvanceResult => {
    state.status = status
    state.waitUntil = null; state.waitEvent = null; state.waitingSince = null
    if (status === 'failed' || status === 'exited' || status === 'converted') endedAt = nodeId
    log(nodeId, kind, detail)
    return { state, trace, entered, endedAt, failedNodes }
  }
  const wait = (nodeId: string, until: number | null, key: string | null, detail?: Record<string, unknown>): AdvanceResult => {
    state.status = 'waiting'; state.node = nodeId
    state.waitUntil = until; state.waitEvent = key; state.waitingSince = state.waitingSince ?? now()
    log(nodeId, 'wait', { until: until ? new Date(until).toISOString() : null, event: key, ...(detail || {}) })
    return { state, trace, entered, endedAt, failedNodes }
  }
  /** The node runs again at `until`. */
  const defer = (nodeId: string, until: number, reason: string): AdvanceResult => {
    state.status = 'waiting'; state.waitUntil = until; state.waitEvent = null; state.waitingSince = now()
    // Still held up by the same thing: that is in the history already.
    if (state.vars._deferred === `${nodeId}:${reason}` && !entered.length && trace.every(x => x.kind === 'resume')) {
      trace.length = 0
      return { state, trace, entered, endedAt, failedNodes }
    }
    state.vars._deferred = `${nodeId}:${reason}`
    log(nodeId, 'deferred', { reason, until: new Date(until).toISOString() })
    return { state, trace, entered, endedAt, failedNodes }
  }
  const enter = (nd: JNode) => {
    if (state.path.length < MAX_PATH) state.path.push(nd.id)
    entered.push(nd.id)
    log(nd.id, 'enter', { type: nd.type })
  }

  if (state.status !== 'active' && state.status !== 'waiting') return { state, trace, entered, failedNodes }

  // Remember the latest reply (reply conditions, {{last_reply}}).
  if (input.kind === 'event' && input.event.type === 'reply') state.vars.last_reply = String(input.event.text || '').slice(0, 1000)

  /** Goals: checked whenever the enrolment moves. Returns a result when one is met. */
  const checkGoals = async (): Promise<AdvanceResult | 'continue' | null> => {
    for (const goal of goalNodes(g)) {
      let met = false
      if (input.kind === 'event' && input.event.type === 'reply' && goal.config.goal === 'replied') met = true
      else if (input.kind === 'event' && input.event.type === 'order_paid' && goal.config.goal === 'order_paid') met = true
      else if (input.kind === 'event' && input.event.type === 'deal_won' && goal.config.goal === 'deal_won') met = true
      else met = await effects.goalMet(goal.config, env.contact, enteredAt)
      if (!met) continue
      enter(goal)
      state.vars._converted_at = now()
      if (goal.config.exit === false) {
        state.status = 'active'; state.waitUntil = null; state.waitEvent = null; state.waitingSince = null
        log(goal.id, 'goal', { exit: false })
        state.node = nextNode(g, goal.id, 'next')?.id || null
        state.vars._converted = true
        return state.node ? 'continue' : finish('converted', goal.id, 'complete')
      }
      return finish('converted', goal.id, 'goal', { exit: true })
    }
    return null
  }

  let cur: JNode | null = byId(state.node)
  if (!cur) return finish('failed', state.node, 'error', { reason: 'node_missing' })

  // Goals first (not on the very first step: the trigger itself may be what the goal looks for).
  if (input.kind !== 'start' && !state.vars._converted) {
    const gr = await checkGoals()
    if (gr && gr !== 'continue') return gr
    if (gr === 'continue') cur = byId(state.node)
    if (!cur) return finish('completed', null, 'complete')
  }

  let skipEnter = false
  // Resume a waiting node.
  if (state.status === 'waiting') {
    const def = getNodeType(cur.type)
    const t = now()
    let handle: string | null = null
    if (def?.kind === 'wait' && cur.type === 'wait.event') {
      const key = state.waitEvent || waitKey(cur.config)
      const due = state.waitUntil !== null && t >= state.waitUntil
      if (input.kind === 'event' && eventMatchesKey(key, input.event)) {
        handle = 'event'
        if (input.event.data) state.vars.event = input.event.data
      } else if (due || input.kind === 'tick') {
        // Before "timed out": it may have happened without anyone telling this contact's journey.
        const happened = await effects.eventSince(key, env.contact, state.waitingSince ?? enteredAt)
          || (key.startsWith('tag:') && !state.vars._had_tag && hasTag(env.contact, key.slice(4)))
        if (happened) {
          handle = 'event'
          if (key === 'reply') state.vars.last_reply = (typeof happened === 'object' && happened.text || '').slice(0, 1000)
          if (typeof happened === 'object' && happened.data) state.vars.event = happened.data
        } else if (due) handle = 'timeout'
      }
      if (!handle) return { state, trace, entered, failedNodes }
    } else if (def?.kind === 'wait') {
      if (state.waitUntil === null || t < state.waitUntil) return { state, trace, entered, failedNodes }
      handle = 'next'
    } else {
      // A deferred step: run it again once due.
      if (state.waitUntil !== null && t < state.waitUntil) return { state, trace, entered, failedNodes }
      skipEnter = true
    }
    log(cur.id, 'resume', handle ? { output: handle } : undefined)
    state.status = 'active'; state.waitUntil = null; state.waitEvent = null; state.waitingSince = null
    if (handle) {
      cur = nextNode(g, cur.id, handle)
      state.node = cur?.id || null
      if (!cur) return finish('completed', null, 'complete')
    }
  }

  const visited = new Set<string>()
  let steps = 0
  while (cur) {
    if (steps && env.outOfTime?.()) { state.node = cur.id; return { state, trace, entered, endedAt, failedNodes } }
    if (++steps > MAX_STEPS_PER_ADVANCE) return finish('failed', cur.id, 'error', { reason: 'too_many_steps' })
    if (visited.has(cur.id)) {
      // Round again through an open time window: once per opening, not again and again while it is open.
      const round = Array.from(visited)
      const win = round.slice(round.indexOf(cur.id)).map(byId).find(n => n?.type === 'wait.window')
      if (!win) return finish('failed', cur.id, 'error', { reason: 'loop' })
      state.node = cur.id
      return defer(cur.id, windowReopens(win.config, now(), env.tz), 'window')
    }
    visited.add(cur.id)
    state.node = cur.id
    state.steps++
    const def = getNodeType(cur.type)
    if (!def) return finish('failed', cur.id, 'error', { reason: 'unknown_type', type: cur.type })
    if (!skipEnter) enter(cur)
    skipEnter = false
    const t = now()

    if (def.kind === 'trigger') { cur = nextNode(g, cur.id, 'next'); if (!cur) return finish('completed', state.node, 'complete'); continue }

    if (def.kind === 'wait') {
      if (cur.type === 'wait.duration') {
        const ms = Math.min(durationMs(cur.config.amount, cur.config.unit), MAX_WAIT_MS)
        if (ms > 0) return wait(cur.id, t + ms, null)
        cur = nextNode(g, cur.id, 'next'); if (!cur) return finish('completed', state.node, 'complete'); continue
      }
      if (cur.type === 'wait.window') {
        const at = windowStart(cur.config, t, env.tz)
        if (at > t) return wait(cur.id, at, null, { window: true })
        cur = nextNode(g, cur.id, 'next'); if (!cur) return finish('completed', state.node, 'complete'); continue
      }
      // wait.event
      const timeout = Math.min(durationMs(cur.config.timeout_amount, cur.config.timeout_unit), MAX_WAIT_MS)
      const key = waitKey(cur.config)
      state.waitingSince = t
      // A tag the contact has already is not "added" while waiting.
      if (key.startsWith('tag:')) state.vars._had_tag = hasTag(env.contact, key.slice(4))
      return wait(cur.id, timeout > 0 ? t + timeout : null, key)
    }

    if (def.kind === 'condition') {
      let handle: string
      if (cur.type === 'cond.field') handle = compareField(fieldValue(env.contact, state.vars, String(cur.config.field || '')), String(cur.config.op || ''), cur.config.value) ? 'yes' : 'no'
      else if (cur.type === 'cond.reply') handle = replyMatches(state.vars.last_reply as string, String(cur.config.op || ''), cur.config.value) ? 'yes' : 'no'
      else if (cur.type === 'cond.segment') {
        // Could not be looked up: the steps before this one are done, so the contact waits here and is asked about again.
        try { handle = (await effects.inSegment(String(cur.config.segment_id || ''), env.contact)) ? 'yes' : 'no' } catch { return defer(cur.id, t + RETRY_MS, 'retry') }
      } else if (cur.type === 'cond.ab_split') {
        const ab = { ...((state.vars.ab || {}) as Record<string, string>) }
        handle = ab[cur.id] || pickVariant(abVariants(cur.config), `${env.seed}:${cur.id}`) || 'a'
        ab[cur.id] = handle
        state.vars.ab = ab
      } else {
        // Conditions registered by other areas evaluate through the action effect ({ detail: { result } }).
        const o = await effects.action({ node: cur, config: cur.config, contact: env.contact, vars: state.vars })
        handle = o.status === 'done' && o.detail?.result === true ? 'yes' : 'no'
      }
      log(cur.id, 'branch', { output: handle })
      cur = nextNode(g, cur.id, handle)
      if (!cur) return finish('completed', state.node, 'complete')
      continue
    }

    if (def.kind === 'action') {
      if (env.heldUp && (def.sends || cur.type === 'act.run_flow')) {
        const passed: JNode | null | undefined = [...state.path].reverse().map(byId).find(n => n?.type === 'wait.window')
        const opens = passed ? windowStart(passed.config, t, env.tz) : t
        if (opens > t) return defer(cur.id, opens, 'window')
      }
      const config = renderConfig(cur.config, env.contact, state.vars, env.personalize)
      let outcome: ActionOutcome
      try { outcome = await effects.action({ node: cur, config, contact: env.contact, vars: state.vars }) } catch (e) { outcome = { status: 'failed', reason: (e as Error)?.message || 'error' } }
      if (outcome.status === 'deferred') return defer(cur.id, outcome.until, outcome.reason)
      log(cur.id, outcome.status === 'done' ? 'action' : outcome.status, { ...(outcome.status !== 'done' ? { reason: outcome.reason } : {}), ...(outcome.detail || {}) })
      if (outcome.status === 'failed') failedNodes.push(cur.id) // counted on the node; the journey goes on
      if (!state.vars._converted) {
        // The step is done: a failed look-up must not repeat it. The goal is checked again on the next move.
        const gr = await checkGoals().catch(() => null)
        if (gr && gr !== 'continue') return gr
        if (gr === 'continue') { cur = byId(state.node); continue }
      }
      cur = nextNode(g, cur.id, 'next')
      if (!cur) return finish('completed', state.node, 'complete')
      continue
    }

    if (def.kind === 'goal') {
      state.vars._converted = true
      state.vars._converted_at = t
      if (cur.config.exit === false) {
        log(cur.id, 'goal', { exit: false })
        cur = nextNode(g, cur.id, 'next')
        if (!cur) return finish('converted', state.node, 'complete')
        continue
      }
      return finish('converted', cur.id, 'goal', { exit: true })
    }

    if (def.kind === 'exit') return finish(state.vars._converted ? 'converted' : 'exited', cur.id, 'exit')
    return finish('failed', cur.id, 'error', { reason: 'unknown_kind' })
  }
  return finish('completed', state.node, 'complete')
}
