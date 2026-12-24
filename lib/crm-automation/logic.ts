// CRM automation — pure rules (no server imports): safe in the browser, the
// API and unit tests (tests/crm-automation/*.test.ts).
//
//   • rules (#29): triggers, conditions, actions — validation + evaluation
//   • assignment (#30/#33): round-robin / load picks, availability, shifts, routing matches
//   • no-reply alerts (#31): business-hours due times, what counts as our reply
//   • sequences (#32): validation, step timing (optional send window), stop decisions
import { addBusinessMinutes, openSpan, parseBusinessHours, type BusinessHours } from '../crm-support/sla'
import { RAW_SOURCES } from '../message-logs/sources'

export type { BusinessHours }
export { parseBusinessHours }

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID_RE.test(v)
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? n : null
}
const intIn = (v: unknown, min: number, max: number, def: number) => {
  const n = num(v)
  return n === null ? def : Math.min(max, Math.max(min, Math.round(n)))
}
const strList = (v: unknown, maxItems: number, maxLen: number): string[] => {
  const arr = Array.isArray(v) ? v : typeof v === 'string' ? v.split(/[,،\n]/) : []
  const out: string[] = []
  for (const x of arr) {
    const s = str(x, maxLen)
    if (s && !out.some(o => o.toLowerCase() === s.toLowerCase())) out.push(s)
    if (out.length >= maxItems) break
  }
  return out
}

export interface FieldError { field: string; code: string }

/* ══ Rules (#29) ═══════════════════════════════════════════════════════════ */

export const RULE_TRIGGERS = [
  'deal_created', 'deal_stage_entered', 'deal_stage_exited', 'deal_won', 'deal_lost', 'deal_idle',
  'lifecycle_changed', 'tag_added', 'task_overdue', 'customer_no_reply',
] as const
export type RuleTrigger = (typeof RULE_TRIGGERS)[number]
export const isRuleTrigger = (v: unknown): v is RuleTrigger => (RULE_TRIGGERS as readonly unknown[]).includes(v)

/** Triggers checked by the runner on a schedule (not from the event queue). */
export const TIME_TRIGGERS: readonly RuleTrigger[] = ['deal_idle', 'task_overdue', 'customer_no_reply']
/** Triggers about a deal (deal conditions apply; deal actions available). */
export const DEAL_TRIGGERS: readonly RuleTrigger[] = ['deal_created', 'deal_stage_entered', 'deal_stage_exited', 'deal_won', 'deal_lost', 'deal_idle']

export const LIFECYCLE_VALUES = ['lead', 'qualified', 'customer', 'repeat', 'vip', 'at_risk'] as const

export interface TriggerConfig {
  pipeline_id?: string | null
  stage_id?: string | null
  /** deal_idle / customer_no_reply: days */
  days?: number
  /** lifecycle_changed: target stage (empty = any) */
  lifecycle?: string | null
  /** tag_added: the tag (empty = any) */
  tag?: string | null
  /** customer_no_reply: what we are waiting on */
  scope?: 'quote' | 'message'
  /**
   * deal_idle: deals that were already stuck before this moment are left out
   * (set by the server: when the rule was set up, or 1970 to include them all).
   */
  from?: string | null
}

export const ACTION_TYPES = [
  'send_whatsapp', 'create_task', 'add_tag', 'remove_tag', 'change_owner', 'move_stage',
  'set_lifecycle', 'notify', 'webhook', 'enroll_sequence',
] as const
export type ActionType = (typeof ACTION_TYPES)[number]

export type PersonTarget = 'deal_owner' | 'contact_owner' | 'account_owner' | string // or a person id

export interface RuleAction {
  type: ActionType
  /** send_whatsapp */ text?: string; template_name?: string; template_lang?: string; instance_id?: string | null
  /** create_task */ title?: string; description?: string; priority?: string; due_in_hours?: number
  /** create_task / notify / change_owner */ assignee?: PersonTarget
  /** notify */ channels?: Array<'in_app' | 'push' | 'email'>; message?: string
  /** add_tag / remove_tag */ tag?: string
  /** move_stage */ stage_id?: string
  /** set_lifecycle */ lifecycle?: string
  /** webhook */ url?: string
  /** enroll_sequence */ sequence_id?: string
  /** change_owner: 'round_robin' | 'load' | person id */ mode?: string
}

export const CONDITION_FIELDS = [
  'deal.value', 'deal.pipeline_id', 'deal.stage_id', 'deal.source', 'deal.owner_member_id',
  'contact.source', 'contact.lifecycle_stage', 'contact.tags', 'contact.lead_score', 'contact.field',
] as const
export type ConditionField = (typeof CONDITION_FIELDS)[number]
export const CONDITION_OPS = ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'contains', 'not_contains', 'is_set', 'not_set'] as const
export type ConditionOp = (typeof CONDITION_OPS)[number]

export interface RuleCondition { field: ConditionField; op: ConditionOp; value?: string; key?: string }

export interface RuleInput {
  name: string
  is_active: boolean
  trigger: RuleTrigger
  trigger_config: TriggerConfig
  conditions: RuleCondition[]
  actions: RuleAction[]
}

export const MAX_ACTIONS = 10
export const MAX_CONDITIONS = 10
const TASK_PRIORITIES = ['low', 'normal', 'high', 'urgent']
const NOTIFY_CHANNELS = ['in_app', 'push', 'email'] as const

function cleanPersonTarget(v: unknown, def: PersonTarget): PersonTarget {
  if (v === 'deal_owner' || v === 'contact_owner' || v === 'account_owner') return v
  return isUuid(v) ? v : def
}

export function sanitizeAction(raw: unknown): { ok: true; action: RuleAction } | { ok: false; code: string } {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const type = r.type as ActionType
  if (!(ACTION_TYPES as readonly unknown[]).includes(type)) return { ok: false, code: 'invalid_action' }
  switch (type) {
    case 'send_whatsapp': {
      const text = str(r.text, 4096)
      const template_name = str(r.template_name, 512).replace(/[^a-z0-9_]/gi, '').toLowerCase()
      if (!text && !template_name) return { ok: false, code: 'text_required' }
      return { ok: true, action: { type, text, template_name: template_name || undefined, template_lang: str(r.template_lang, 15) || undefined, instance_id: isUuid(r.instance_id) ? r.instance_id : null } }
    }
    case 'create_task': {
      const title = str(r.title, 200)
      if (!title) return { ok: false, code: 'title_required' }
      const priority = TASK_PRIORITIES.includes(String(r.priority)) ? String(r.priority) : 'normal'
      return { ok: true, action: { type, title, description: str(r.description, 2000) || undefined, priority, due_in_hours: intIn(r.due_in_hours, 0, 24 * 365, 24), assignee: cleanPersonTarget(r.assignee, 'deal_owner') } }
    }
    case 'add_tag': case 'remove_tag': {
      const tag = str(r.tag, 50)
      if (!tag) return { ok: false, code: 'tag_required' }
      return { ok: true, action: { type, tag } }
    }
    case 'change_owner': {
      const mode = r.mode === 'round_robin' || r.mode === 'load' ? r.mode : isUuid(r.mode) ? r.mode : null
      if (!mode) return { ok: false, code: 'owner_required' }
      return { ok: true, action: { type, mode } }
    }
    case 'move_stage': {
      if (!isUuid(r.stage_id)) return { ok: false, code: 'stage_required' }
      return { ok: true, action: { type, stage_id: r.stage_id } }
    }
    case 'set_lifecycle': {
      if (!(LIFECYCLE_VALUES as readonly unknown[]).includes(r.lifecycle)) return { ok: false, code: 'lifecycle_required' }
      return { ok: true, action: { type, lifecycle: r.lifecycle as string } }
    }
    case 'notify': {
      const channels = (Array.isArray(r.channels) ? r.channels : ['in_app', 'push']).filter((c): c is (typeof NOTIFY_CHANNELS)[number] => (NOTIFY_CHANNELS as readonly unknown[]).includes(c))
      const message = str(r.message, 500)
      if (!message) return { ok: false, code: 'message_required' }
      return { ok: true, action: { type, channels: channels.length ? Array.from(new Set(channels)) : ['in_app'], message, assignee: cleanPersonTarget(r.assignee, 'deal_owner') } }
    }
    case 'webhook': {
      const url = str(r.url, 2000)
      if (!/^https:\/\/[^\s/$.?#].[^\s]*$/i.test(url)) return { ok: false, code: 'url_invalid' }
      return { ok: true, action: { type, url } }
    }
    case 'enroll_sequence': {
      if (!isUuid(r.sequence_id)) return { ok: false, code: 'sequence_required' }
      return { ok: true, action: { type, sequence_id: r.sequence_id } }
    }
  }
  return { ok: false, code: 'invalid_action' }
}

export function sanitizeCondition(raw: unknown): RuleCondition | null {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  if (!(CONDITION_FIELDS as readonly unknown[]).includes(r.field)) return null
  if (!(CONDITION_OPS as readonly unknown[]).includes(r.op)) return null
  const c: RuleCondition = { field: r.field as ConditionField, op: r.op as ConditionOp }
  if (c.op !== 'is_set' && c.op !== 'not_set') {
    c.value = str(r.value, 200)
    // An empty value never matches, or always does ("does not contain").
    if (!c.value || (['gt', 'gte', 'lt', 'lte'].includes(c.op) && num(c.value) === null)) return null
  }
  if (c.field === 'contact.field') {
    const key = str(r.key, 64)
    if (!/^[A-Za-z0-9_.-]{1,64}$/.test(key)) return null
    c.key = key
  }
  return c
}

export function sanitizeTriggerConfig(trigger: RuleTrigger, raw: unknown): TriggerConfig {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const c: TriggerConfig = {}
  if (DEAL_TRIGGERS.includes(trigger)) {
    if (isUuid(r.pipeline_id)) c.pipeline_id = r.pipeline_id
    if (isUuid(r.stage_id)) c.stage_id = r.stage_id
  }
  if (trigger === 'deal_idle') c.days = intIn(r.days, 1, 365, 7)
  if (trigger === 'customer_no_reply') {
    c.days = intIn(r.days, 1, 90, 3)
    c.scope = r.scope === 'message' ? 'message' : 'quote'
  }
  if (trigger === 'lifecycle_changed' && (LIFECYCLE_VALUES as readonly unknown[]).includes(r.lifecycle)) c.lifecycle = r.lifecycle as string
  if (trigger === 'tag_added') { const tag = str(r.tag, 50); if (tag) c.tag = tag }
  return c
}

/** Deal conditions and "Move to stage" need a deal: only rules that start with one have it. */
export const conditionFits = (trigger: RuleTrigger, c: Pick<RuleCondition, 'field'>): boolean => DEAL_TRIGGERS.includes(trigger) || !c.field.startsWith('deal.')
export const actionFits = (trigger: RuleTrigger, a: Pick<RuleAction, 'type'>): boolean => DEAL_TRIGGERS.includes(trigger) || a.type !== 'move_stage'

/**
 * Validate a posted rule. `partial` (PATCH) keeps unspecified fields out;
 * `current` is the rule as it is stored, so that a new trigger is also
 * checked against the conditions and actions it keeps.
 */
export function sanitizeRule(raw: unknown, partial = false, current?: Pick<RuleInput, 'trigger' | 'conditions' | 'actions'>): { ok: true; rule: Partial<RuleInput> } | { ok: false; errors: FieldError[] } {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const errors: FieldError[] = []
  const out: Partial<RuleInput> = {}
  if (!partial || r.name !== undefined) {
    const name = str(r.name, 120)
    if (!name) errors.push({ field: 'name', code: 'required' })
    else out.name = name
  }
  if (r.is_active !== undefined) out.is_active = r.is_active === true
  else if (!partial) out.is_active = true
  if (!partial || r.trigger !== undefined) {
    if (!isRuleTrigger(r.trigger)) errors.push({ field: 'trigger', code: 'invalid' })
    else out.trigger = r.trigger
  }
  if (out.trigger && (!partial || r.trigger_config !== undefined || r.trigger !== undefined)) out.trigger_config = sanitizeTriggerConfig(out.trigger, r.trigger_config)
  else if (r.trigger_config !== undefined) errors.push({ field: 'trigger', code: 'required' })
  if (!partial || r.conditions !== undefined) {
    const list = Array.isArray(r.conditions) ? r.conditions : []
    if (list.length > MAX_CONDITIONS) errors.push({ field: 'conditions', code: 'too_many' })
    const conds: RuleCondition[] = []
    list.slice(0, MAX_CONDITIONS).forEach((c, i) => {
      const x = sanitizeCondition(c)
      if (!x) errors.push({ field: `conditions.${i}`, code: 'invalid' })
      else conds.push(x)
    })
    out.conditions = conds
  }
  if (!partial || r.actions !== undefined) {
    const list = Array.isArray(r.actions) ? r.actions : []
    if (!list.length) errors.push({ field: 'actions', code: 'required' })
    if (list.length > MAX_ACTIONS) errors.push({ field: 'actions', code: 'too_many' })
    const acts: RuleAction[] = []
    list.slice(0, MAX_ACTIONS).forEach((a, i) => {
      const x = sanitizeAction(a)
      if (!x.ok) errors.push({ field: `actions.${i}`, code: x.code })
      else acts.push(x.action)
    })
    out.actions = acts
  }
  const trigger = out.trigger || current?.trigger
  if (trigger && !errors.length && (out.trigger || out.conditions || out.actions)) {
    ;(out.conditions || current?.conditions || []).forEach((c, i) => { if (!conditionFits(trigger, c)) errors.push({ field: `conditions.${i}`, code: 'not_for_trigger' }) })
    ;(out.actions || current?.actions || []).forEach((a, i) => { if (!actionFits(trigger, a)) errors.push({ field: `actions.${i}`, code: 'not_for_trigger' }) })
  }
  return errors.length ? { ok: false, errors } : { ok: true, rule: out }
}

/* ── Evaluating ─────────────────────────────────────────────────────────── */

export interface QueuedEvent {
  kind: 'deal_created' | 'deal_stage_changed' | 'deal_won' | 'deal_lost' | 'lifecycle_changed' | 'tag_added'
  data: Record<string, unknown>
}

export interface DealFacts {
  id: string; pipeline_id: string; stage_id: string; value: number; source: string | null
  owner_member_id: string | null; status: string; title?: string
}
export interface ContactFacts {
  id: string; phone?: string | null; name?: string | null; source: string | null; lifecycle_stage: string | null
  tags: string[]; lead_score: number | null; variables: Record<string, unknown> | null; owner_id?: string | null
}

/** Rule triggers a queued event can start, in order. */
export function triggersForEvent(kind: QueuedEvent['kind']): RuleTrigger[] {
  if (kind === 'deal_stage_changed') return ['deal_stage_exited', 'deal_stage_entered']
  return [kind]
}

/** Does `rule` (trigger + config) fire for this queued event? */
export function eventMatchesRule(rule: { trigger: string; trigger_config?: TriggerConfig | null }, ev: QueuedEvent, deal?: Pick<DealFacts, 'pipeline_id'> | null): boolean {
  const cfg = rule.trigger_config || {}
  const d = ev.data || {}
  const pipelineOk = (p: unknown) => !cfg.pipeline_id || cfg.pipeline_id === p
  switch (rule.trigger) {
    case 'deal_created':
      return ev.kind === 'deal_created' && pipelineOk(d.pipeline_id ?? deal?.pipeline_id) && (!cfg.stage_id || cfg.stage_id === d.stage_id)
    case 'deal_stage_entered':
      return ev.kind === 'deal_stage_changed' && pipelineOk(d.to_pipeline_id) && (!cfg.stage_id || cfg.stage_id === d.to_stage_id)
    case 'deal_stage_exited':
      return ev.kind === 'deal_stage_changed' && pipelineOk(d.from_pipeline_id) && (!cfg.stage_id || cfg.stage_id === d.from_stage_id)
    case 'deal_won': case 'deal_lost':
      return ev.kind === rule.trigger && pipelineOk(deal?.pipeline_id)
    case 'lifecycle_changed':
      return ev.kind === 'lifecycle_changed' && (!cfg.lifecycle || cfg.lifecycle === d.to)
    case 'tag_added': {
      if (ev.kind !== 'tag_added') return false
      const tags = Array.isArray(d.tags) ? (d.tags as unknown[]).map(t => String(t).toLowerCase()) : []
      return !cfg.tag || tags.includes(cfg.tag.toLowerCase())
    }
  }
  return false
}

function compare(op: ConditionOp, actual: unknown, expected: string | undefined): boolean {
  const isSet = actual !== null && actual !== undefined && actual !== '' && !(Array.isArray(actual) && !actual.length)
  if (op === 'is_set') return isSet
  if (op === 'not_set') return !isSet
  const exp = (expected ?? '').trim()
  if (Array.isArray(actual)) {
    const list = actual.map(x => String(x).toLowerCase())
    const has = list.includes(exp.toLowerCase())
    if (op === 'contains' || op === 'eq') return has
    if (op === 'not_contains' || op === 'neq') return !has
    return false
  }
  const a = actual === null || actual === undefined ? '' : String(actual)
  if (op === 'gt' || op === 'gte' || op === 'lt' || op === 'lte') {
    const x = num(a), y = num(exp)
    if (x === null || y === null) return false
    return op === 'gt' ? x > y : op === 'gte' ? x >= y : op === 'lt' ? x < y : x <= y
  }
  const al = a.toLowerCase(), el = exp.toLowerCase()
  if (op === 'eq') return al === el
  if (op === 'neq') return al !== el
  if (op === 'contains') return !!el && al.includes(el)
  if (op === 'not_contains') return !el || !al.includes(el)
  return false
}

export function conditionValue(c: RuleCondition, deal: DealFacts | null, contact: ContactFacts | null): unknown {
  switch (c.field) {
    case 'deal.value': return deal ? Number(deal.value) : null
    case 'deal.pipeline_id': return deal?.pipeline_id ?? null
    case 'deal.stage_id': return deal?.stage_id ?? null
    case 'deal.source': return deal?.source ?? null
    case 'deal.owner_member_id': return deal?.owner_member_id ?? null
    case 'contact.source': return contact?.source ?? null
    case 'contact.lifecycle_stage': return contact?.lifecycle_stage ?? null
    case 'contact.tags': return contact?.tags ?? []
    case 'contact.lead_score': return contact?.lead_score ?? null
    case 'contact.field': {
      const v = contact?.variables && c.key ? (contact.variables as Record<string, unknown>)[c.key] : null
      return v === undefined ? null : v
    }
  }
  return null
}

/** All conditions must hold (AND). A deal condition without a deal fails. */
export function conditionsHold(conditions: RuleCondition[] | null | undefined, deal: DealFacts | null, contact: ContactFacts | null): boolean {
  for (const c of conditions || []) {
    if (c.field.startsWith('deal.') && !deal) return false
    if (c.field.startsWith('contact.') && !contact) return false
    if (!compare(c.op, conditionValue(c, deal, contact), c.value)) return false
  }
  return true
}

/** Message text with {name} {first_name} {phone} {deal_title} {deal_value} {stage} {owner_name} {<custom field>}. */
export function fillTemplate(text: string, vars: Record<string, string | number | null | undefined>): string {
  return text.replace(/\{([A-Za-z0-9_.-]{1,64})\}/g, (m, k: string) => {
    const v = vars[k]
    return v === null || v === undefined ? '' : String(v)
  }).replace(/[ \t]{2,}/g, ' ').trim()
}

export function messageVars(p: {
  contact?: Pick<ContactFacts, 'name' | 'phone' | 'variables'> | null
  deal?: { title?: string | null; value?: number | null; currency?: string | null } | null
  stageName?: string | null; ownerName?: string | null
}): Record<string, string> {
  const v: Record<string, string> = {}
  const vars = (p.contact?.variables && typeof p.contact.variables === 'object' ? p.contact.variables : {}) as Record<string, unknown>
  for (const [k, x] of Object.entries(vars)) if (x !== null && x !== undefined && typeof x !== 'object') v[k] = String(x)
  const name = (p.contact?.name || '').trim()
  v.name = name
  v.first_name = name.split(/\s+/)[0] || ''
  v.phone = p.contact?.phone ? `+${String(p.contact.phone).replace(/^\+/, '')}` : ''
  v.deal_title = p.deal?.title || ''
  v.deal_value = p.deal?.value !== undefined && p.deal?.value !== null ? `${Number(p.deal.value).toLocaleString('en-US', { maximumFractionDigits: 2 })}${p.deal.currency ? ` ${p.deal.currency}` : ''}` : ''
  v.stage = p.stageName || ''
  v.owner_name = p.ownerName || ''
  return v
}

/** Loop guard: at most this many runs of one rule for the same deal / contact in 24 h. */
export const MAX_RUNS_PER_ENTITY_DAY = 5

/* ══ Assignment (#30) + routing (#33) ═════════════════════════════════════ */

export type AssignStrategy = 'round_robin' | 'load'

/** Next person after `cursor` in a stable order (ids sorted), wrapping around. */
export function pickRoundRobin(candidates: string[], cursor: string | null | undefined): string | null {
  if (!candidates.length) return null
  const sorted = [...candidates].sort()
  if (!cursor) return sorted[0]
  const next = sorted.find(id => id > cursor)
  return next || sorted[0]
}

/** Fewest open items; ties broken round-robin after `cursor`. */
export function pickByLoad(candidates: string[], loads: Record<string, number>, cursor?: string | null): string | null {
  if (!candidates.length) return null
  const min = Math.min(...candidates.map(id => loads[id] ?? 0))
  return pickRoundRobin(candidates.filter(id => (loads[id] ?? 0) === min), cursor)
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/** Weekday (0 = Sunday) and minutes since midnight of `now` in `tz`. */
export function wallClock(now: Date, tz: string): { weekday: number; minutes: number } {
  let parts: Intl.DateTimeFormatPart[]
  try {
    parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).formatToParts(now)
  } catch {
    parts = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).formatToParts(now)
  }
  const get = (t: string) => parts.find(p => p.type === t)?.value || ''
  return { weekday: Math.max(0, WEEKDAYS.indexOf(get('weekday'))), minutes: (parseInt(get('hour'), 10) % 24) * 60 + parseInt(get('minute'), 10) }
}

/** Inside the opening hours / shift right now? (a shift of the day before may run past midnight) */
export function withinHours(hours: BusinessHours | null | undefined, now: Date = new Date()): boolean {
  if (!hours) return true
  const { weekday, minutes } = wallClock(now, hours.timezone)
  const today = openSpan(hours.days[weekday]), before = openSpan(hours.days[(weekday + 6) % 7])
  return (!!today && minutes >= today[0] && minutes < today[1]) || (!!before && minutes < before[1] - 1440)
}

export interface PresenceRow { member_id: string; status: string; away_until?: string | null }
export interface ShiftRow { member_id: string; timezone: string; days: unknown; is_active: boolean }

export function effectiveStatus(p: PresenceRow | undefined, now: Date = new Date()): 'available' | 'away' {
  if (!p || p.status !== 'away') return 'available'
  if (p.away_until && Date.parse(p.away_until) <= now.getTime()) return 'available'
  return 'away'
}

export function shiftHours(s: ShiftRow | undefined): BusinessHours | null {
  if (!s || !s.is_active) return null
  return parseBusinessHours({ timezone: s.timezone, days: s.days })
}

/**
 * Who may get new work right now: the pool (empty = everyone), minus people
 * set to away (respectAvailability), minus people off shift (useShifts:
 * Business plan + setting; a person without a schedule counts as on shift).
 */
export function eligibleMembers(p: {
  people: string[]; pool: string[]; presence: PresenceRow[]; shifts: ShiftRow[]
  respectAvailability: boolean; useShifts: boolean; now?: Date
}): string[] {
  const now = p.now || new Date()
  const poolSet = new Set(p.pool)
  const base = p.pool.length ? p.people.filter(id => poolSet.has(id)) : p.people
  return base.filter(id => {
    if (p.respectAvailability && effectiveStatus(p.presence.find(x => x.member_id === id), now) === 'away') return false
    if (p.useShifts) {
      const h = shiftHours(p.shifts.find(x => x.member_id === id))
      if (h && !withinHours(h, now)) return false
    }
    return true
  })
}

export const ROUTING_MATCH_TYPES = ['vip', 'high_value', 'keyword', 'ad_source', 'country', 'language', 'source', 'tag'] as const
export type RoutingMatchType = (typeof ROUTING_MATCH_TYPES)[number]
/** Match types of the Starter lead assignment (#30); the others need routing rules (#33, Pro). */
export const BASIC_MATCH_TYPES: readonly RoutingMatchType[] = ['country', 'language', 'source']

export interface RoutingRuleInput {
  name: string; is_active: boolean; match_type: RoutingMatchType; match_config: Record<string, unknown>
  target_members: string[]; strategy: AssignStrategy; set_priority: 'normal' | 'high' | 'urgent' | null
}

export const LANGS = ['ar', 'en', 'fr', 'tr'] as const

export function sanitizeRoutingRule(raw: unknown, partial = false): { ok: true; rule: Partial<RoutingRuleInput> } | { ok: false; errors: FieldError[] } {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const errors: FieldError[] = []
  const out: Partial<RoutingRuleInput> = {}
  if (!partial || r.name !== undefined) {
    const name = str(r.name, 120)
    if (!name) errors.push({ field: 'name', code: 'required' }); else out.name = name
  }
  if (r.is_active !== undefined) out.is_active = r.is_active === true
  if (!partial || r.match_type !== undefined) {
    if (!(ROUTING_MATCH_TYPES as readonly unknown[]).includes(r.match_type)) errors.push({ field: 'match_type', code: 'invalid' })
    else out.match_type = r.match_type as RoutingMatchType
  }
  if (out.match_type) {
    const c = (r.match_config && typeof r.match_config === 'object' ? r.match_config : {}) as Record<string, unknown>
    const cfg: Record<string, unknown> = {}
    switch (out.match_type) {
      case 'high_value': { const v = num(c.min_value); if (v === null || v < 0) errors.push({ field: 'match_config', code: 'min_value_required' }); else cfg.min_value = v; break }
      case 'keyword': { const k = strList(c.keywords, 30, 60); if (!k.length) errors.push({ field: 'match_config', code: 'keywords_required' }); else cfg.keywords = k; break }
      case 'country': { const k = strList(c.countries, 60, 10).map(x => x.toUpperCase()).filter(x => /^[A-Z]{2}$/.test(x)); if (!k.length) errors.push({ field: 'match_config', code: 'countries_required' }); else cfg.countries = k; break }
      case 'language': { const k = strList(c.languages, 4, 10).map(x => x.toLowerCase()).filter(x => (LANGS as readonly string[]).includes(x)); if (!k.length) errors.push({ field: 'match_config', code: 'languages_required' }); else cfg.languages = k; break }
      case 'source': { const k = strList(c.sources, 20, 40).map(x => x.toLowerCase()); if (!k.length) errors.push({ field: 'match_config', code: 'sources_required' }); else cfg.sources = k; break }
      case 'tag': { const k = strList(c.tags, 20, 50); if (!k.length) errors.push({ field: 'match_config', code: 'tags_required' }); else cfg.tags = k; break }
    }
    out.match_config = cfg
  }
  if (!partial || r.target_members !== undefined) {
    const ids = (Array.isArray(r.target_members) ? r.target_members : []).filter(isUuid).slice(0, 50)
    if (!ids.length) errors.push({ field: 'target_members', code: 'required' }); else out.target_members = Array.from(new Set(ids))
  }
  if (!partial || r.strategy !== undefined) out.strategy = r.strategy === 'load' ? 'load' : 'round_robin'
  if (!partial || r.set_priority !== undefined) out.set_priority = r.set_priority === 'high' || r.set_priority === 'urgent' || r.set_priority === 'normal' ? r.set_priority : null
  return errors.length ? { ok: false, errors } : { ok: true, rule: out }
}

// Words that say which of the two it is; the letters ö, ü and ç alone do not (Turkish and French both have ü and ç).
const TURKISH_WORDS = /(?<!\p{L})(merhaba|selam|teşekkür(ler)?|tesekkur(ler)?|nasıl|nasil|fiyat[ıi]?|ücreti?|ucreti?|lütfen|lutfen|evet|hayır|hayir|ne kadar|kaç|kac|var m[ıi]|çok|cok|için|icin|kargo|sipariş(im)?|siparis(im)?|adet|tane|bir|bu|şu|ve|istiyorum|iyi günler|günaydın|gunaydin|türkçe|turkce|beden|renk|stokta?|ürün|urun)(?!\p{L})/u
const FRENCH_WORDS = /(?<!\p{L})(bonjour|bonsoir|salut|merci|prix|combien|svp|je|vous|nous|est-ce|c'est|quel(le)?s?|avez|voudrais|oui|avec|pour|les|des|une|livraison|commande|taille|couleur)(?!\p{L})/u

/** Rough language of a customer message: Arabic script, Turkish / French words and letters, else English. */
export function detectLanguage(text: string | null | undefined): 'ar' | 'tr' | 'fr' | 'en' | null {
  const t = String(text || '').trim()
  if (!t) return null
  const letters = t.replace(/[^\p{L}]/gu, '')
  if (!letters) return null
  const arabic = (letters.match(/[؀-ۿݐ-ݿࢠ-ࣿ]/g) || []).length
  if (arabic / letters.length >= 0.3) return 'ar'
  const lower = t.replace(/İ/g, 'i').toLowerCase().replace(/’/g, "'")
  if (/[ğış]/.test(lower)) return 'tr'
  const french = FRENCH_WORDS.test(lower), turkish = TURKISH_WORDS.test(lower)
  if (turkish && !french) return 'tr'
  if (french || /[àâæéèêëîïôœùûÿ]/.test(lower)) return 'fr'
  if (/[öüç]/.test(lower)) return 'tr'
  return /[a-z]/i.test(letters) ? 'en' : null
}

export interface RoutingContext {
  text: string
  contact: Pick<ContactFacts, 'tags' | 'lifecycle_stage' | 'source' | 'variables'> | null
  openDealValue: number
  fromAd: boolean
  country: string | null
  language: string | null
}

export function routingRuleMatches(rule: { match_type: string; match_config?: Record<string, unknown> | null }, ctx: RoutingContext): boolean {
  const c = rule.match_config || {}
  const tags = (ctx.contact?.tags || []).map(t => String(t).toLowerCase())
  const list = (k: string) => (Array.isArray(c[k]) ? (c[k] as unknown[]).map(x => String(x).toLowerCase()) : [])
  switch (rule.match_type) {
    case 'vip': return ctx.contact?.lifecycle_stage === 'vip' || tags.includes('vip')
    case 'high_value': { const min = num(c.min_value); return min !== null && ctx.openDealValue >= min && ctx.openDealValue > 0 }
    case 'keyword': {
      const text = ` ${ctx.text.toLowerCase()} `
      return list('keywords').some(k => k && text.includes(k))
    }
    case 'ad_source': return ctx.fromAd || ctx.contact?.source === 'ad'
    case 'country': return !!ctx.country && list('countries').includes(ctx.country.toLowerCase())
    case 'language': {
      const fieldLang = ctx.contact?.variables && typeof (ctx.contact.variables as Record<string, unknown>).language === 'string'
        ? String((ctx.contact.variables as Record<string, unknown>).language).slice(0, 2).toLowerCase() : null
      const lang = fieldLang || ctx.language
      return !!lang && list('languages').includes(lang)
    }
    case 'source': return !!ctx.contact?.source && list('sources').includes(String(ctx.contact.source).toLowerCase())
    case 'tag': return list('tags').some(t => tags.includes(t))
  }
  return false
}

/* ══ No-reply alerts (#31) ════════════════════════════════════════════════ */

export interface NoReplySettings {
  noreply_minutes: number; escalate_enabled: boolean; escalate_minutes: number
  noreply_business_hours: boolean; business_hours: unknown
}

/** When to alert the assignee and when to escalate, counting business minutes when set. */
export function noReplyDueTimes(since: Date, s: NoReplySettings): { alertAt: Date; escalateAt: Date | null } {
  const hours = s.noreply_business_hours ? parseBusinessHours(s.business_hours) : null
  const alertAt = addBusinessMinutes(since, Math.max(1, s.noreply_minutes), hours)
  const escalateAt = s.escalate_enabled ? addBusinessMinutes(since, Math.max(1, s.noreply_minutes) + Math.max(1, s.escalate_minutes), hours) : null
  return { alertAt, escalateAt }
}

/** Sources of automatic outbound messages: they do not count as "we answered". */
export const AUTOMATIC_SOURCES = [
  'automation', 'chatbot', 'flow', 'ai', 'ai_assistant', 'campaign', 'auto_campaign', 'notification', 'appointments', 'sequence', 'crm_sequence', 'journey', 'otp',
  'cod_confirmation', 'receipt_reader', 'commerce', 'opt_out_confirmation',
] as const

/** An outbound message that is a person's answer (inbox, support desk, API, app). */
export function isHumanReply(meta: Record<string, unknown> | null | undefined): boolean {
  const m = meta || {}
  if (m.sent_by) return true
  if (m.automated === true) return false
  const src = typeof m.source === 'string' ? m.source : ''
  return !src.startsWith('wa_flow') && !(AUTOMATIC_SOURCES as readonly string[]).includes(src)
}

/** meta.source of messages a person wrote or the account's API sent. */
export const OUR_SOURCES: readonly string[] = [...RAW_SOURCES.inbox, ...RAW_SOURCES.api]

/**
 * "Our last message" of the rule "The customer does not reply": written by a person or sent by the account's API.
 * crm_rule_due() (migration 555) makes the same test in the database.
 */
export function isOurMessage(meta: Record<string, unknown> | null | undefined): boolean {
  const m = meta || {}
  return !!m.sent_by || (m.automated !== true && (!m.source || OUR_SOURCES.includes(String(m.source))))
}

/* ══ Sequences (#32) ══════════════════════════════════════════════════════ */

export const STEP_KINDS = ['text', 'template', 'media', 'task'] as const
export type StepKind = (typeof STEP_KINDS)[number]
export const MEDIA_TYPES = ['image', 'video', 'document'] as const
export const MAX_STEPS = 20

export interface StepInput { id?: string; delay_minutes: number; kind: StepKind; config: Record<string, unknown> }

export function sanitizeStep(raw: unknown): { ok: true; step: StepInput } | { ok: false; code: string } {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const kind = r.kind as StepKind
  if (!(STEP_KINDS as readonly unknown[]).includes(kind)) return { ok: false, code: 'invalid_kind' }
  const delay = intIn(r.delay_minutes, 0, 525600, 0)
  const c = (r.config && typeof r.config === 'object' ? r.config : {}) as Record<string, unknown>
  const tplName = str(c.template_name, 512).replace(/[^a-z0-9_]/gi, '').toLowerCase()
  const tpl = tplName ? { template_name: tplName, template_lang: str(c.template_lang, 15) || 'en' } : {}
  const id = isUuid(r.id) ? r.id : undefined
  switch (kind) {
    case 'text': {
      const text = str(c.text, 4096)
      if (!text) return { ok: false, code: 'text_required' }
      return { ok: true, step: { id, delay_minutes: delay, kind, config: { text, ...tpl } } }
    }
    case 'template': {
      if (!tplName) return { ok: false, code: 'template_required' }
      const params = (Array.isArray(c.params) ? c.params : []).slice(0, 10).map(p => str(p, 500))
      return { ok: true, step: { id, delay_minutes: delay, kind, config: { ...tpl, params, text: str(c.text, 4096) } } }
    }
    case 'media': {
      const url = str(c.media_url, 2000)
      if (!/^https:\/\//i.test(url)) return { ok: false, code: 'media_required' }
      const media_type = (MEDIA_TYPES as readonly unknown[]).includes(c.media_type) ? c.media_type : 'image'
      return { ok: true, step: { id, delay_minutes: delay, kind, config: { media_url: url, media_type, caption: str(c.caption, 1024), ...tpl } } }
    }
    case 'task': {
      const title = str(c.title, 200)
      if (!title) return { ok: false, code: 'title_required' }
      const priority = TASK_PRIORITIES.includes(String(c.priority)) ? String(c.priority) : 'normal'
      return { ok: true, step: { id, delay_minutes: delay, kind, config: { title, description: str(c.description, 2000), priority, due_in_hours: intIn(c.due_in_hours, 0, 8760, 24), assignee: cleanPersonTarget(c.assignee, 'deal_owner') } } }
    }
  }
  return { ok: false, code: 'invalid_kind' }
}

export interface SequenceInput {
  name: string; description: string | null; is_active: boolean; instance_id: string | null
  stop_on_reply: boolean; stop_on_booking: boolean; stop_on_payment: boolean; stop_on_deal_closed: boolean
  send_window: BusinessHours | null
}

export function sanitizeSequence(raw: unknown, partial = false): { ok: true; seq: Partial<SequenceInput>; steps?: StepInput[] } | { ok: false; errors: FieldError[] } {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const errors: FieldError[] = []
  const out: Partial<SequenceInput> = {}
  if (!partial || r.name !== undefined) {
    const name = str(r.name, 120)
    if (!name) errors.push({ field: 'name', code: 'required' }); else out.name = name
  }
  if (r.description !== undefined) out.description = str(r.description, 500) || null
  if (r.is_active !== undefined) out.is_active = r.is_active === true
  if (r.instance_id !== undefined) out.instance_id = isUuid(r.instance_id) ? r.instance_id : null
  for (const k of ['stop_on_reply', 'stop_on_booking', 'stop_on_payment', 'stop_on_deal_closed'] as const) {
    if (r[k] !== undefined) out[k] = r[k] === true
  }
  if (r.send_window !== undefined) {
    out.send_window = r.send_window ? parseBusinessHours(r.send_window) : null
    if (r.send_window && (!out.send_window || neverOpen(out.send_window))) errors.push({ field: 'send_window', code: 'no_open_day' })
  }
  let steps: StepInput[] | undefined
  if (r.steps !== undefined || !partial) {
    const list = Array.isArray(r.steps) ? r.steps : []
    if (!list.length) errors.push({ field: 'steps', code: 'required' })
    if (list.length > MAX_STEPS) errors.push({ field: 'steps', code: 'too_many' })
    steps = []
    list.slice(0, MAX_STEPS).forEach((s, i) => {
      const x = sanitizeStep(s)
      if (!x.ok) errors.push({ field: `steps.${i}`, code: x.code })
      else steps!.push(x.step)
    })
  }
  return errors.length ? { ok: false, errors } : { ok: true, seq: out, steps }
}

/** Hours without a single open day: nothing may ever be sent, so messages wait until the hours are changed. */
export const neverOpen = (window: BusinessHours | null | undefined): boolean => !!window && !window.days.some(d => d.open)

/** First moment at or after `at` inside `window` (no window = `at`; never open = an hour later, to look again). */
export function nextOpenTime(at: Date, window: BusinessHours | null | undefined): Date {
  if (!window) return at
  if (neverOpen(window)) return new Date(at.getTime() + 3600_000)
  if (withinHours(window, at)) return at
  // addBusinessMinutes(at, 1) lands 1 min after the next opening; step back.
  const t = addBusinessMinutes(at, 1, window)
  return new Date(t.getTime() - 60_000)
}

/** When a step becomes due: `delay` after `from`, moved into the send window. */
export function stepDueAt(from: Date, delayMinutes: number, window?: BusinessHours | null): Date {
  return nextOpenTime(new Date(from.getTime() + Math.max(0, delayMinutes) * 60_000), window)
}

export type StopReason = 'reply' | 'booking' | 'payment' | 'deal_won' | 'deal_lost'

export interface StopSignals {
  replied: boolean; booked: boolean; paid: boolean; dealStatus: 'open' | 'won' | 'lost' | null
}

/** Why an enrollment should stop now, or null. */
export function stopReason(seq: Pick<SequenceInput, 'stop_on_reply' | 'stop_on_booking' | 'stop_on_payment' | 'stop_on_deal_closed'>, s: StopSignals): StopReason | null {
  if (seq.stop_on_reply && s.replied) return 'reply'
  if (seq.stop_on_deal_closed && s.dealStatus === 'won') return 'deal_won'
  if (seq.stop_on_deal_closed && s.dealStatus === 'lost') return 'deal_lost'
  if (seq.stop_on_booking && s.booked) return 'booking'
  if (seq.stop_on_payment && s.paid) return 'payment'
  return null
}

/** Human summary of a delay for lists ("2 d 3 h"). Units are keys for the UI. */
export function splitDelay(minutes: number): { days: number; hours: number; minutes: number } {
  const m = Math.max(0, Math.round(minutes))
  return { days: Math.floor(m / 1440), hours: Math.floor((m % 1440) / 60), minutes: m % 60 }
}

/* ══ Team chat (#106) ═════════════════════════════════════════════════════ */

export const dmKey = (a: string, b: string) => (a < b ? `${a}:${b}` : `${b}:${a}`)

export interface ChatRef { type: 'conversation' | 'deal' | 'contact'; id: string; label: string }

export function sanitizeRefs(raw: unknown): ChatRef[] {
  const out: ChatRef[] = []
  for (const x of Array.isArray(raw) ? raw : []) {
    const r = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>
    if (!['conversation', 'deal', 'contact'].includes(String(r.type)) || !isUuid(r.id)) continue
    if (out.some(o => o.type === r.type && o.id === r.id)) continue
    out.push({ type: r.type as ChatRef['type'], id: r.id, label: str(r.label, 120) })
    if (out.length >= 5) break
  }
  return out
}

/** Adds the messages the list does not have yet, in the order they were written. */
export function mergeMessages<T extends { id: string; created_at: string }>(list: T[], more: T[]): T[] {
  const byId = new Map([...list, ...more].map(m => [m.id, m])) // an edited or deleted one replaces what is on screen
  return Array.from(byId.values()).sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0))
}

/** @mentions in a chat message: tokens "@[Name](uuid)". */
export function extractMentions(body: string): string[] {
  const ids = new Set<string>()
  for (const m of body.matchAll(/@\[[^\]]{1,80}\]\(([0-9a-f-]{36})\)/gi)) if (isUuid(m[1])) ids.add(m[1].toLowerCase())
  return Array.from(ids)
}

/** Someone who can be mentioned; `name` as it stands in the text, after the "@". */
export interface Mentionable { id: string; name: string }
export const mentionName = (name: string): string => name.replace(/[[\]()@]/g, '').replace(/\s+/g, ' ').trim().slice(0, 80)

/** A stored message as people read and edit it: "@Name" for every token, and who that was. */
export function readableMentions(body: string): { text: string; mentioned: Mentionable[] } {
  const mentioned: Mentionable[] = []
  const text = body.replace(/@\[([^\]]{1,80})\]\(([0-9a-f-]{36})\)/gi, (_m, name: string, id: string) => { mentioned.push({ id, name }); return `@${name}` })
  return { text, mentioned }
}

/**
 * The text as it is stored: "@Name" becomes a token. `picked` = chosen from the list, in order; other
 * people count when their full name was typed and nobody else has it.
 */
export function storedMentions(text: string, picked: Mentionable[], people: Mentionable[]): string {
  const ids = new Map<string, string[]>()
  for (const p of picked) ids.set(p.name, [...(ids.get(p.name) || []), p.id])
  for (const p of people) {
    const name = mentionName(p.name)
    if (name && !ids.has(name) && people.filter(x => mentionName(x.name) === name).length === 1) ids.set(name, [p.id])
  }
  const names = Array.from(ids.keys()).sort((a, b) => b.length - a.length) // "@Omar Saleh" before "@Omar"
  let out = ''
  for (let i = 0; i < text.length;) {
    const name = text[i] === '@' && !/[\p{L}\p{N}]/u.test(text[i - 1] || '')
      ? names.find(n => text.startsWith(n, i + 1) && !/[\p{L}\p{N}]/u.test(text[i + 1 + n.length] || '')) : undefined
    if (!name) { out += text[i++]; continue }
    const left = ids.get(name)!
    out += `@[${name}](${left.length > 1 ? left.shift() : left[0]})` // two people of one name: in the order they were chosen
    i += name.length + 1
  }
  return out
}
