// Sandbox (#125) — types and constants shared by the browser and the server (no imports).
import type { TraceEntry } from './interpreter'
import type { EnrolmentStatus } from './types'
import type { JourneyAccountSettings } from './types'
import type { SendRules } from '@/lib/number-health/send-window'
import type { JourneyEventType } from './interpreter'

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

/** Most messages a check can count. */
export const MAX_MESSAGES_CHECK = 500

// The contact's tags ("vip, new") and custom fields ("city=Riyadh, plan=gold") as text.
export const formatTags = (tags: string[]) => tags.join(', ')
export const parseTags = (text: string) => text.split(/[,،]/).map(x => x.trim()).filter(Boolean)
export const formatFields = (fields: Record<string, string>) => Object.entries(fields).map(([k, v]) => (v ? `${k}=${v}` : k)).join(', ')
export const parseFields = (text: string): Record<string, string> => Object.fromEntries(
  text.split(/[,،]/).map(p => { const at = p.indexOf('='); return at < 0 ? [p.trim(), ''] : [p.slice(0, at).trim(), p.slice(at + 1).trim()] }).filter(p => p[0]))

export interface SimMessage {
  dir: 'in' | 'out' | 'system'
  text: string
  at: number
  nodeId?: string | null
  /** out: whatsapp · template · products · email · sms · instagram; system: what would have happened. */
  channel?: string
  /** system messages: a code for the UI (task, deal, webhook, handoff, flow, tag, field, lifecycle, sequence, skipped, failed, deferred). */
  code?: string
  detail?: Record<string, unknown>
  /** Index of the step of the run it belongs to (times repeat). */
  step?: number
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
  /** false: the account sends from a QR number and has no official one, so template steps fail. */
  templates?: boolean
  /** Journeys: values the trigger provides (order total, form fields…). */
  triggerVars?: Record<string, unknown>
}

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

