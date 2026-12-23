// CRM journeys — node type registry (browser + server, no imports beyond types).
//
// Every node a journey can hold is described here: its kind, palette group,
// output handles, default config and validation. The canvas, the validator,
// the interpreter and the sandbox all read this one registry.
//
// Other areas plug in through registerNodeType() (see lib/journeys/adapters.ts):
//   - crm/automation (wave B): new triggers / actions and "enroll in sequence"
//   - crm/channels (wave B): email / SMS / Instagram senders
//   - crm/ai (wave B): hand-off to the AI sales agent
// A node whose `adapter` is not available on the server still validates and can
// be drawn; at run time it is skipped and the step is logged as "unavailable".
import type { Channel, NodeConfig, NodeKind, PaletteGroup } from './types'

export interface NodeTypeDef {
  type: string
  kind: NodeKind
  group: PaletteGroup
  /** Output handle ids for a given config (empty = the journey ends after this node). */
  outputs: (config: NodeConfig) => string[]
  defaults: () => NodeConfig
  /** Error codes (translated in the UI: locales/dashboard/journeys/builder `err_<code>`). */
  validate: (config: NodeConfig) => string[]
  /** Sends a message to the contact (counts against frequency caps and quiet hours). */
  sends?: Channel
  /** Implemented by another area through an adapter (name in lib/journeys/adapters.ts). */
  adapter?: string
  /** Labels for node types registered by other areas (built-in ones are in the locale files). */
  labels?: Partial<Record<'en' | 'ar' | 'fr' | 'tr', string>>
}

const NEXT = () => ['next']
const YES_NO = () => ['yes', 'no']
const none = () => [] as string[]

const s = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
const n = (v: unknown) => (typeof v === 'number' ? v : Number(v))
const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/
const UUIDISH = /^[0-9a-f-]{36}$/i
const req = (cond: boolean, code: string) => (cond ? [] : [code])

export const DURATION_UNITS = ['minutes', 'hours', 'days'] as const
export type DurationUnit = (typeof DURATION_UNITS)[number]
export const durationMs = (amount: unknown, unit: unknown): number => {
  const a = Math.max(0, Math.floor(n(amount) || 0))
  const m = unit === 'days' ? 86_400_000 : unit === 'hours' ? 3_600_000 : 60_000
  return a * m
}
/** Longest single wait: 365 days. */
export const MAX_WAIT_MS = 365 * 86_400_000

export const WAIT_EVENTS = ['reply', 'order_paid', 'deal_won', 'tag_added', 'api_event', 'form_submitted'] as const
export const FIELD_OPS = ['equals', 'not_equals', 'contains', 'not_contains', 'gt', 'lt', 'is_set', 'is_not_set'] as const
export const REPLY_OPS = ['contains', 'equals', 'any_keyword', 'is_number', 'any_reply'] as const
export const CONTACT_FIELDS = ['name', 'phone', 'email', 'tags', 'lifecycle_stage', 'lead_score'] as const
export const GOAL_TYPES = ['tag', 'deal_won', 'order_paid', 'lifecycle', 'field', 'replied'] as const
export const LIFECYCLE = ['lead', 'qualified', 'customer', 'repeat', 'vip', 'at_risk'] as const

function validDuration(c: NodeConfig, amountKey = 'amount', unitKey = 'unit'): string[] {
  const ms = durationMs(c[amountKey], c[unitKey])
  if (!(DURATION_UNITS as readonly string[]).includes(String(c[unitKey]))) return ['duration_invalid']
  if (ms <= 0) return ['duration_invalid']
  if (ms > MAX_WAIT_MS) return ['duration_too_long']
  return []
}

function fieldRef(c: NodeConfig): string[] {
  const f = s(c.field)
  if (!f) return ['field_required']
  if (!(CONTACT_FIELDS as readonly string[]).includes(f) && !/^(var|trigger)\.[A-Za-z0-9_.-]{1,64}$/.test(f)) return ['field_invalid']
  return []
}

const CORE: NodeTypeDef[] = [
  // ── Entry triggers ────────────────────────────────────────────────────────
  { type: 'trigger.segment_entered', kind: 'trigger', group: 'triggers', outputs: NEXT,
    defaults: () => ({ segment_id: '', include_existing: false }),
    validate: c => req(UUIDISH.test(s(c.segment_id)), 'segment_required') },
  { type: 'trigger.form_submitted', kind: 'trigger', group: 'triggers', outputs: NEXT,
    defaults: () => ({ page_id: '', form_id: '' }), // a landing page or a lead form; both empty = any
    validate: () => [] },
  { type: 'trigger.deal_stage', kind: 'trigger', group: 'triggers', outputs: NEXT,
    defaults: () => ({ pipeline_id: '', stage_id: '' }),
    validate: c => req(UUIDISH.test(s(c.stage_id)), 'stage_required') },
  { type: 'trigger.order_paid', kind: 'trigger', group: 'triggers', outputs: NEXT,
    defaults: () => ({ min_total: 0 }),
    validate: c => req(!(n(c.min_total) < 0), 'amount_invalid') },
  { type: 'trigger.tag_added', kind: 'trigger', group: 'triggers', outputs: NEXT,
    defaults: () => ({ tag: '', include_existing: false }),
    validate: c => req(!!s(c.tag) && s(c.tag).length <= 60, 'tag_required') },
  { type: 'trigger.date_field', kind: 'trigger', group: 'triggers', outputs: NEXT,
    defaults: () => ({ field: 'birthday', offset_days: 0, time: '10:00', yearly: true }),
    validate: c => [
      ...req(/^[A-Za-z0-9_.-]{1,64}$/.test(s(c.field)), 'field_required'),
      ...req(Number.isInteger(n(c.offset_days)) && Math.abs(n(c.offset_days)) <= 365, 'offset_invalid'),
      ...req(HHMM.test(s(c.time)), 'time_invalid'),
    ] },
  { type: 'trigger.api_event', kind: 'trigger', group: 'triggers', outputs: NEXT,
    defaults: () => ({ event: '' }),
    validate: c => req(/^[a-z0-9_.:-]{1,64}$/i.test(s(c.event)), 'event_name_required') },
  { type: 'trigger.manual', kind: 'trigger', group: 'triggers', outputs: NEXT, defaults: () => ({}), validate: () => [] },

  // ── Timing ────────────────────────────────────────────────────────────────
  { type: 'wait.duration', kind: 'wait', group: 'timing', outputs: NEXT,
    defaults: () => ({ amount: 1, unit: 'days' }), validate: c => validDuration(c) },
  { type: 'wait.window', kind: 'wait', group: 'timing', outputs: NEXT,
    defaults: () => ({ days: [0, 1, 2, 3, 4, 5, 6], start: '10:00', end: '18:00' }),
    validate: c => [
      ...req(Array.isArray(c.days) && (c.days as unknown[]).length > 0 && (c.days as unknown[]).every(d => Number.isInteger(d) && (d as number) >= 0 && (d as number) <= 6), 'days_required'),
      ...req(HHMM.test(s(c.start)) && HHMM.test(s(c.end)) && s(c.start) !== s(c.end), 'time_invalid'),
    ] },
  { type: 'wait.event', kind: 'wait', group: 'timing', outputs: () => ['event', 'timeout'],
    defaults: () => ({ event: 'reply', name: '', tag: '', timeout_amount: 2, timeout_unit: 'days' }),
    validate: c => [
      ...req((WAIT_EVENTS as readonly string[]).includes(s(c.event)), 'event_required'),
      ...(s(c.event) === 'api_event' ? req(/^[a-z0-9_.:-]{1,64}$/i.test(s(c.name)), 'event_name_required') : []),
      ...(s(c.event) === 'tag_added' ? req(!!s(c.tag), 'tag_required') : []),
      ...validDuration(c, 'timeout_amount', 'timeout_unit'),
    ] },

  // ── Logic ─────────────────────────────────────────────────────────────────
  { type: 'cond.field', kind: 'condition', group: 'logic', outputs: YES_NO,
    defaults: () => ({ field: 'tags', op: 'contains', value: '' }),
    validate: c => [...fieldRef(c), ...req((FIELD_OPS as readonly string[]).includes(s(c.op)), 'op_invalid')] },
  { type: 'cond.segment', kind: 'condition', group: 'logic', outputs: YES_NO,
    defaults: () => ({ segment_id: '' }), validate: c => req(UUIDISH.test(s(c.segment_id)), 'segment_required') },
  { type: 'cond.reply', kind: 'condition', group: 'logic', outputs: YES_NO,
    defaults: () => ({ op: 'contains', value: '' }),
    validate: c => [
      ...req((REPLY_OPS as readonly string[]).includes(s(c.op)), 'op_invalid'),
      ...(['contains', 'equals', 'any_keyword'].includes(s(c.op)) ? req(!!s(c.value), 'value_required') : []),
    ] },
  { type: 'cond.ab_split', kind: 'condition', group: 'logic',
    outputs: c => abVariants(c).map(v => v.key),
    defaults: () => ({ variants: [{ key: 'a', weight: 50 }, { key: 'b', weight: 50 }] }),
    validate: c => {
      const v = abVariants(c)
      if (v.length < 2 || v.length > 4) return ['ab_variants']
      return req(v.reduce((t, x) => t + x.weight, 0) === 100, 'ab_weights')
    } },

  // ── Messaging ─────────────────────────────────────────────────────────────
  { type: 'act.wa_text', kind: 'action', group: 'messaging', outputs: NEXT, sends: 'whatsapp',
    defaults: () => ({ text: '' }), validate: c => req(!!s(c.text) && s(c.text).length <= 4096, 'text_required') },
  { type: 'act.wa_template', kind: 'action', group: 'messaging', outputs: NEXT, sends: 'whatsapp',
    defaults: () => ({ name: '', language: 'en', params: [] }),
    validate: c => [
      ...req(/^[a-z0-9_]{1,512}$/.test(s(c.name)), 'template_required'),
      ...req(Array.isArray(c.params ?? []) && ((c.params as unknown[]) || []).length <= 10, 'params_invalid'),
    ] },
  { type: 'act.wa_products', kind: 'action', group: 'messaging', outputs: NEXT, sends: 'whatsapp',
    defaults: () => ({ product_ids: [], text: '' }),
    validate: c => req(Array.isArray(c.product_ids) && (c.product_ids as unknown[]).length > 0 && (c.product_ids as unknown[]).length <= 10, 'products_required') },
  { type: 'act.email', kind: 'action', group: 'messaging', outputs: NEXT, sends: 'email', adapter: 'channel.email',
    defaults: () => ({ subject: '', body: '' }),
    validate: c => [...req(!!s(c.subject), 'subject_required'), ...req(!!s(c.body), 'text_required')] },
  { type: 'act.sms', kind: 'action', group: 'messaging', outputs: NEXT, sends: 'sms', adapter: 'channel.sms',
    defaults: () => ({ text: '' }), validate: c => req(!!s(c.text) && s(c.text).length <= 1600, 'text_required') },
  { type: 'act.instagram', kind: 'action', group: 'messaging', outputs: NEXT, sends: 'instagram', adapter: 'channel.instagram',
    defaults: () => ({ text: '' }), validate: c => req(!!s(c.text) && s(c.text).length <= 1000, 'text_required') },

  // ── CRM ───────────────────────────────────────────────────────────────────
  { type: 'act.create_task', kind: 'action', group: 'crm', outputs: NEXT,
    defaults: () => ({ title: '', due_in_hours: 24, priority: 'normal', assignee_id: '' }),
    validate: c => [
      ...req(!!s(c.title) && s(c.title).length <= 200, 'title_required'),
      ...req(['low', 'normal', 'high', 'urgent'].includes(s(c.priority) || 'normal'), 'priority_invalid'),
    ] },
  { type: 'act.create_deal', kind: 'action', group: 'crm', outputs: NEXT,
    defaults: () => ({ title: '{{name}}', pipeline_id: '', stage_id: '', value: 0 }),
    validate: c => [...req(!!s(c.title), 'title_required'), ...req(!(n(c.value) < 0), 'amount_invalid')] },
  { type: 'act.update_field', kind: 'action', group: 'crm', outputs: NEXT,
    defaults: () => ({ field: '', value: '' }),
    validate: c => req(/^(name|email|var\.[A-Za-z0-9_.-]{1,64})$/.test(s(c.field)), 'field_required') },
  { type: 'act.add_tag', kind: 'action', group: 'crm', outputs: NEXT,
    defaults: () => ({ tag: '' }), validate: c => req(!!s(c.tag) && s(c.tag).length <= 60, 'tag_required') },
  { type: 'act.remove_tag', kind: 'action', group: 'crm', outputs: NEXT,
    defaults: () => ({ tag: '' }), validate: c => req(!!s(c.tag) && s(c.tag).length <= 60, 'tag_required') },
  { type: 'act.set_lifecycle', kind: 'action', group: 'crm', outputs: NEXT,
    defaults: () => ({ stage: 'qualified' }), validate: c => req((LIFECYCLE as readonly string[]).includes(s(c.stage)), 'stage_required') },
  { type: 'act.handoff', kind: 'action', group: 'crm', outputs: NEXT,
    defaults: () => ({ to: 'human', assignee_id: '', note: '', ai_channel: 'whatsapp' }),
    validate: c => req(['human', 'ai'].includes(s(c.to)) && (!s(c.ai_channel) || ['whatsapp', 'instagram', 'messenger', 'telegram', 'sms', 'email'].includes(s(c.ai_channel))), 'handoff_invalid') },

  // ── Integrations ──────────────────────────────────────────────────────────
  { type: 'act.webhook', kind: 'action', group: 'integrations', outputs: NEXT,
    defaults: () => ({ url: '' }), validate: c => req(/^https:\/\/[^\s]{4,2000}$/i.test(s(c.url)), 'url_invalid') },
  { type: 'act.sequence', kind: 'action', group: 'integrations', outputs: NEXT, adapter: 'automation.sequence',
    defaults: () => ({ sequence_id: '' }), validate: c => req(!!s(c.sequence_id), 'sequence_required') },
  { type: 'act.run_flow', kind: 'action', group: 'integrations', outputs: NEXT,
    defaults: () => ({ flow_id: '' }), validate: c => req(UUIDISH.test(s(c.flow_id)), 'flow_required') },

  // ── Outcome ───────────────────────────────────────────────────────────────
  { type: 'goal', kind: 'goal', group: 'outcome',
    outputs: c => (c.exit === false ? ['next'] : []),
    defaults: () => ({ goal: 'order_paid', value: '', field: '', exit: true }),
    validate: c => [
      ...req((GOAL_TYPES as readonly string[]).includes(s(c.goal)), 'goal_required'),
      ...(['tag', 'lifecycle'].includes(s(c.goal)) ? req(!!s(c.value), 'value_required') : []),
      ...(s(c.goal) === 'field' ? fieldRef(c) : []),
    ] },
  { type: 'exit', kind: 'exit', group: 'outcome', outputs: none, defaults: () => ({}), validate: () => [] },
]

export function abVariants(c: NodeConfig): Array<{ key: string; weight: number }> {
  const raw = Array.isArray(c.variants) ? c.variants : []
  const out: Array<{ key: string; weight: number }> = []
  for (const v of raw.slice(0, 6)) {
    const key = s((v as Record<string, unknown>)?.key).toLowerCase()
    const weight = Math.max(0, Math.min(100, Math.round(n((v as Record<string, unknown>)?.weight) || 0)))
    if (/^[a-z]$/.test(key) && !out.some(o => o.key === key)) out.push({ key, weight })
  }
  return out
}

/** The variants plus one more, under the first free letter (null: four is the most). */
export function addVariant(vs: Array<{ key: string; weight: number }>): Array<{ key: string; weight: number }> | null {
  const key = ['a', 'b', 'c', 'd'].find(k => !vs.some(v => v.key === k))
  return key && vs.length < 4 ? [...vs, { key, weight: 0 }] : null
}

const REGISTRY = new Map<string, NodeTypeDef>(CORE.map(d => [d.type, d]))

/** Add (or replace) a node type — used by other areas' adapters at integration. */
export function registerNodeType(def: NodeTypeDef): void {
  if (!/^[a-z]+\.[a-z0-9_.]+$|^(goal|exit)$/.test(def.type)) throw new Error(`Invalid node type id: ${def.type}`)
  REGISTRY.set(def.type, def)
}

export const getNodeType = (type: string): NodeTypeDef | undefined => REGISTRY.get(type)
export const listNodeTypes = (): NodeTypeDef[] => Array.from(REGISTRY.values())
export const isTrigger = (type: string) => getNodeType(type)?.kind === 'trigger'

export const PALETTE_GROUPS: PaletteGroup[] = ['triggers', 'timing', 'logic', 'messaging', 'crm', 'integrations', 'outcome']
