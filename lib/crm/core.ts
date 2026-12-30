// CRM business rules shared by the API, the dashboard and the mobile app.
//
// Pure and dependency-free (no imports): runs in the browser, on the server
// and in `node scripts/crm-check.mjs` (TypeScript type stripping).
//
//   lifecycle stages · contact sources · task priorities
//   typed custom fields (definitions + value validation)
//   lead score (transparent rules → score + breakdown)
//   duplicate detection + merge plan
//   task buckets (overdue / today / upcoming) and "remind me" presets
//   @mentions in notes
//   CRM list filters (saved views)

import { isCurrencyCode } from '../currencies'
import { toLatinDigits } from '../bot-text'
/* ── Enumerations ─────────────────────────────────────────────────────────── */

export const LIFECYCLE_STAGES = ['lead', 'qualified', 'customer', 'repeat', 'vip', 'at_risk'] as const
export type LifecycleStage = (typeof LIFECYCLE_STAGES)[number]
export const isLifecycleStage = (v: unknown): v is LifecycleStage => (LIFECYCLE_STAGES as readonly unknown[]).includes(v)

export const CONTACT_SOURCES = ['manual', 'import', 'campaign_link', 'ad', 'form', 'store', 'whatsapp', 'api', 'other'] as const
export type ContactSource = (typeof CONTACT_SOURCES)[number]
export const isContactSource = (v: unknown): v is ContactSource => (CONTACT_SOURCES as readonly unknown[]).includes(v)

export const TASK_PRIORITIES = ['low', 'normal', 'high', 'urgent'] as const
export type TaskPriority = (typeof TASK_PRIORITIES)[number]
export const isTaskPriority = (v: unknown): v is TaskPriority => (TASK_PRIORITIES as readonly unknown[]).includes(v)

export const TASK_STATUSES = ['open', 'done', 'cancelled'] as const
export type TaskStatus = (typeof TASK_STATUSES)[number]
export const isTaskStatus = (v: unknown): v is TaskStatus => (TASK_STATUSES as readonly unknown[]).includes(v)

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const isUuidLike = (v: unknown): v is string => typeof v === 'string' && UUID_RE.test(v)

/* ── Typed custom fields ──────────────────────────────────────────────────── */
// Values live in contacts.variables (string → string), the custom fields the
// product already had: a definition only adds a label, a type and validation.

export const FIELD_TYPES = ['text', 'number', 'date', 'select', 'currency', 'file'] as const
export type FieldType = (typeof FIELD_TYPES)[number]

export interface FieldDefinition {
  key: string
  label: string
  type: FieldType
  options: string[]
  currency: string | null
}

export const FIELD_KEY_RE = /^[A-Za-z0-9_.-]{1,64}$/
const UNSAFE_KEYS = ['__proto__', 'constructor', 'prototype']
/** Columns of the contact itself. */
const CONTACT_KEYS = ['name', 'phone', 'email']

export type FieldDefError = 'invalid_key' | 'reserved_key' | 'invalid_label' | 'invalid_type' | 'invalid_options' | 'invalid_currency'

/** Sanitise a posted definition. Keys are immutable after creation (they are the variable names); `reserved` are the names used next to them. */
export function sanitizeFieldDefinition(raw: unknown, reserved: string[] = CONTACT_KEYS): { ok: true; def: FieldDefinition } | { ok: false; error: FieldDefError } {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const key = typeof r.key === 'string' ? r.key.trim() : ''
  if (!FIELD_KEY_RE.test(key)) return { ok: false, error: 'invalid_key' }
  if ([...UNSAFE_KEYS, ...reserved].includes(key.toLowerCase())) return { ok: false, error: 'reserved_key' }
  const label = typeof r.label === 'string' ? r.label.trim().slice(0, 80) : ''
  if (!label) return { ok: false, error: 'invalid_label' }
  const type = r.type
  if (!(FIELD_TYPES as readonly unknown[]).includes(type)) return { ok: false, error: 'invalid_type' }
  let options: string[] = []
  if (type === 'select') {
    const list = Array.isArray(r.options) ? r.options : []
    options = Array.from(new Set(list.filter((o): o is string => typeof o === 'string').map(o => o.trim().slice(0, 80)).filter(Boolean)))
    if (!options.length || options.length > 50) return { ok: false, error: 'invalid_options' }
  }
  let currency: string | null = null
  if (type === 'currency') {
    currency = typeof r.currency === 'string' ? r.currency.trim().toUpperCase() : ''
    if (!isCurrencyCode(currency)) return { ok: false, error: 'invalid_currency' }
  }
  return { ok: true, def: { key, label, type: type as FieldType, options, currency } }
}

export type FieldValueError = 'not_a_number' | 'not_a_date' | 'not_an_option' | 'not_a_url' | 'too_long'

/**
 * Validate and normalise one value for its field. '' / null → null (the key
 * is removed). Numbers are stored as plain decimals ("1250.5"), currency with
 * two decimals ("1250.50"), dates as YYYY-MM-DD, files as https URLs.
 */
export function normalizeFieldValue(def: Pick<FieldDefinition, 'type' | 'options'>, raw: unknown): { ok: true; value: string | null } | { ok: false; error: FieldValueError } {
  if (raw === null || raw === undefined) return { ok: true, value: null }
  const s = String(typeof raw === 'number' ? raw : typeof raw === 'string' ? raw : '').trim()
  if (!s) return { ok: true, value: null }
  if (s.length > 1000) return { ok: false, error: 'too_long' }
  switch (def.type) {
    case 'number':
    case 'currency': {
      const clean = toLatinDigits(s).replace(/[\s,\u066C]/g, '').replace('\u066B', '.')
      if (!/^-?\d{1,15}(\.\d{1,6})?$/.test(clean)) return { ok: false, error: 'not_a_number' }
      const n = Number(clean)
      if (!Number.isFinite(n)) return { ok: false, error: 'not_a_number' }
      return { ok: true, value: def.type === 'currency' ? n.toFixed(2) : String(n) }
    }
    case 'date': {
      const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(toLatinDigits(s))
      if (!m) return { ok: false, error: 'not_a_date' }
      const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]))
      if (d.getUTCFullYear() !== +m[1] || d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3]) return { ok: false, error: 'not_a_date' }
      return { ok: true, value: `${m[1]}-${m[2]}-${m[3]}` }
    }
    case 'select':
      return def.options.includes(s) ? { ok: true, value: s } : { ok: false, error: 'not_an_option' }
    case 'file':
      return /^https:\/\/[^\s]+$/i.test(s) ? { ok: true, value: s } : { ok: false, error: 'not_a_url' }
    default:
      return { ok: true, value: s }
  }
}

/** The value of a filter the way it is stored: "1,250.5" finds a currency field saved as "1250.50". A value the field cannot hold stays as typed. */
export function fieldFilterValue(def: Pick<FieldDefinition, 'type' | 'options'>, typed: string): { value: string; also: string[] } {
  const v = normalizeFieldValue(def, typed)
  if (!v.ok || v.value === null) return { value: typed, also: [] }
  // Values written before the field had a type, or by an import.
  const also = def.type === 'number' || def.type === 'currency' ? [String(Number(v.value)), Number(v.value).toFixed(2), typed.trim()] : []
  return { value: v.value, also: Array.from(new Set(also)).filter(x => x !== v.value) }
}

/* ── Lead score ───────────────────────────────────────────────────────────── */
// Transparent: each rule is shown in the UI with its points, cap and what it
// counted for this contact. Score = sum of rule points, clamped to 0–100.

export const SCORE_RULE_KEYS = [
  'inbound_message', 'recent_reply', 'campaign_read', 'link_click', 'store_order', 'has_email', 'customer_stage', 'opted_out',
  'ai_buying_intent', // CRM AI (lib/ai-crm): buying intent of the latest conversation — high = full points, medium = half
] as const
export type ScoreRuleKey = (typeof SCORE_RULE_KEYS)[number]

export interface ScoreRule { points: number; cap: number; enabled: boolean }
export type ScoreRules = Record<ScoreRuleKey, ScoreRule>

/** Per-occurrence rules use `cap` as the most points they can add; flat rules ignore it. */
export const PER_OCCURRENCE_RULES: readonly ScoreRuleKey[] = ['inbound_message', 'campaign_read', 'link_click', 'store_order']

export const DEFAULT_SCORE_RULES: ScoreRules = {
  inbound_message: { points: 4, cap: 30, enabled: true },   // per message received from them, last 30 days
  recent_reply:    { points: 15, cap: 15, enabled: true },  // they wrote in the last 7 days
  campaign_read:   { points: 2, cap: 10, enabled: true },   // per campaign message they read, last 30 days
  link_click:      { points: 5, cap: 15, enabled: true },   // per tracked-link click, last 30 days
  store_order:     { points: 10, cap: 30, enabled: true },  // per store order notification, last 90 days
  has_email:       { points: 5, cap: 5, enabled: true },
  customer_stage:  { points: 10, cap: 10, enabled: true },  // lifecycle is customer / repeat / VIP
  opted_out:       { points: -40, cap: 40, enabled: true }, // unsubscribed from messages
  ai_buying_intent: { points: 15, cap: 15, enabled: true }, // AI: high buying intent (medium = half)
}

const clampInt = (v: unknown, min: number, max: number, def: number) => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : def
}

export function sanitizeScoreRules(raw: unknown): ScoreRules {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const out = {} as ScoreRules
  for (const k of SCORE_RULE_KEYS) {
    const d = DEFAULT_SCORE_RULES[k]
    const r = (src[k] && typeof src[k] === 'object' ? src[k] : {}) as Record<string, unknown>
    out[k] = {
      points: clampInt(r.points, -100, 100, d.points),
      cap: clampInt(r.cap, 0, 100, d.cap),
      enabled: typeof r.enabled === 'boolean' ? r.enabled : d.enabled,
    }
  }
  return out
}

export interface EngagementSignals {
  inbound30d: number
  lastInboundAt: string | null
  campaignReads30d: number
  linkClicks30d: number
  storeOrders90d: number
  hasEmail: boolean
  lifecycle: string | null
  optedOut: boolean
  blocked: boolean
  /** Buying intent of the latest AI conversation analysis (lib/ai-crm), when any. */
  aiIntent?: 'none' | 'low' | 'medium' | 'high' | null
}

export interface ScoreLine { rule: ScoreRuleKey; count: number; points: number }
export interface ScoreResult { score: number; breakdown: ScoreLine[] }

export function computeLeadScore(s: EngagementSignals, rules: ScoreRules = DEFAULT_SCORE_RULES, now: Date = new Date()): ScoreResult {
  const breakdown: ScoreLine[] = []
  const recent = !!s.lastInboundAt && now.getTime() - new Date(s.lastInboundAt).getTime() <= 7 * 86400_000
  const counts: Record<ScoreRuleKey, number> = {
    inbound_message: Math.max(0, s.inbound30d | 0),
    recent_reply: recent ? 1 : 0,
    campaign_read: Math.max(0, s.campaignReads30d | 0),
    link_click: Math.max(0, s.linkClicks30d | 0),
    store_order: Math.max(0, s.storeOrders90d | 0),
    has_email: s.hasEmail ? 1 : 0,
    customer_stage: s.lifecycle === 'customer' || s.lifecycle === 'repeat' || s.lifecycle === 'vip' ? 1 : 0,
    opted_out: s.optedOut ? 1 : 0,
    ai_buying_intent: s.aiIntent === 'high' || s.aiIntent === 'medium' ? 1 : 0,
  }
  let total = 0
  for (const k of SCORE_RULE_KEYS) {
    const r = rules[k]
    if (!r?.enabled || !counts[k]) continue
    let pts: number
    if (PER_OCCURRENCE_RULES.includes(k)) {
      const raw = counts[k] * r.points
      pts = r.points >= 0 ? Math.min(raw, r.cap) : Math.max(raw, -r.cap)
    } else {
      pts = k === 'ai_buying_intent' && s.aiIntent === 'medium' ? Math.round(r.points / 2) : r.points
    }
    if (pts === 0) continue
    breakdown.push({ rule: k, count: counts[k], points: pts })
    total += pts
  }
  if (s.blocked) return { score: 0, breakdown }
  return { score: Math.min(100, Math.max(0, Math.round(total))), breakdown }
}

export type ScoreBand = 'cold' | 'warm' | 'hot'
export const scoreBand = (score: number): ScoreBand => (score >= 60 ? 'hot' : score >= 30 ? 'warm' : 'cold')

/* ── Duplicates ───────────────────────────────────────────────────────────── */

export interface DupCandidate { id: string; phone: string | null; email: string | null; name: string | null; created_at?: string }
export type DupReason = 'phone' | 'email' | 'name'
export interface DupGroup { ids: string[]; reasons: DupReason[] }

/** Last 9 digits of a phone: "966501234567", "0501234567" and "501234567" match. */
export function phoneMatchKey(phone: string | null | undefined): string | null {
  const d = String(phone || '').replace(/\D/g, '')
  return d.length >= 8 ? d.slice(-9) : null
}

export function emailMatchKey(email: string | null | undefined): string | null {
  const e = String(email || '').trim().toLowerCase()
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : null
}

/** Lower-case letters/digits only, diacritics and Arabic tatweel/harakat removed; two words or more. */
export function nameMatchKey(name: string | null | undefined): string | null {
  const n = String(name || '')
    .normalize('NFKD')
    .replace(/[̀-ًͯ-ٰٟـ]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
  return n.split(' ').length >= 2 && n.length >= 5 ? n : null
}

/**
 * Groups of probable duplicates (union of pairs sharing a phone key, an email
 * or a full name). `dismissed` holds "a|b" pairs (sorted ids) marked "not a
 * duplicate"; those pairs are not joined.
 */
export function findDuplicateGroups(rows: DupCandidate[], dismissed: Set<string> = new Set()): DupGroup[] {
  const parent = new Map<string, string>()
  const find = (x: string): string => {
    let r = x
    while (parent.get(r) !== r) r = parent.get(r)!
    parent.set(x, r)
    return r
  }
  const reasonsOf = new Map<string, Set<DupReason>>()
  for (const r of rows) parent.set(r.id, r.id)
  const index = (keyOf: (r: DupCandidate) => string | null, reason: DupReason) => {
    const by = new Map<string, string[]>()
    for (const r of rows) {
      const k = keyOf(r)
      if (k) (by.get(k) || by.set(k, []).get(k)!).push(r.id)
    }
    for (const ids of Array.from(by.values())) {
      if (ids.length < 2) continue
      for (let i = 1; i < ids.length; i++) {
        const a = ids[0], b = ids[i]
        if (dismissed.has(pairKey(a, b))) continue
        const ra = find(a), rb = find(b)
        if (ra !== rb) parent.set(rb, ra)
        for (const id of [a, b]) (reasonsOf.get(id) || reasonsOf.set(id, new Set()).get(id)!).add(reason)
      }
    }
  }
  index(r => phoneMatchKey(r.phone), 'phone')
  index(r => emailMatchKey(r.email), 'email')
  index(r => nameMatchKey(r.name), 'name')

  const groups = new Map<string, DupGroup>()
  for (const r of rows) {
    if (!reasonsOf.has(r.id)) continue
    const root = find(r.id)
    const g = groups.get(root) || groups.set(root, { ids: [], reasons: [] }).get(root)!
    g.ids.push(r.id)
    for (const reason of Array.from(reasonsOf.get(r.id)!)) if (!g.reasons.includes(reason)) g.reasons.push(reason)
  }
  const order: DupReason[] = ['phone', 'email', 'name']
  return Array.from(groups.values())
    .filter(g => g.ids.length > 1)
    .map(g => ({ ids: g.ids, reasons: order.filter(o => g.reasons.includes(o)) }))
}

export const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`)

export interface MergeableContact {
  id: string
  name: string | null
  email: string | null
  tags: string[] | null
  variables: Record<string, unknown> | null
  opted_out: boolean | null
  is_blocked: boolean | null
  lifecycle_stage?: string | null
  lead_score?: number | null
  owner_id?: string | null
  source?: string | null
  source_detail?: unknown
  created_at?: string | null
  wa_user_id?: string | null
}

const STAGE_RANK: Record<string, number> = { lead: 0, qualified: 1, at_risk: 2, customer: 3, repeat: 4, vip: 5 }

/**
 * Field values the primary contact keeps after absorbing `other`. The primary
 * wins wherever it has a value; tags and custom fields are combined; opt-out
 * and block are kept when either contact has them (never re-subscribe someone).
 */
export function mergePlan(primary: MergeableContact, other: MergeableContact) {
  const vars: Record<string, unknown> = {}
  const pv = primary.variables && typeof primary.variables === 'object' ? primary.variables : {}
  const ov = other.variables && typeof other.variables === 'object' ? other.variables : {}
  for (const [k, v] of Object.entries(ov)) if (Object.keys(vars).length < 100) vars[k] = v
  for (const [k, v] of Object.entries(pv)) if (v !== '' && v !== null && v !== undefined) vars[k] = v
  const ps = primary.lifecycle_stage || 'lead'
  const os = other.lifecycle_stage || 'lead'
  const olderOther = !!other.created_at && !!primary.created_at && other.created_at < primary.created_at
  return {
    name: primary.name || other.name || null,
    email: primary.email || other.email || null,
    tags: Array.from(new Set([...(primary.tags || []), ...(other.tags || [])])).slice(0, 100),
    variables: vars,
    opted_out: !!primary.opted_out || !!other.opted_out,
    is_blocked: !!primary.is_blocked || !!other.is_blocked,
    lifecycle_stage: (STAGE_RANK[os] ?? 0) > (STAGE_RANK[ps] ?? 0) ? os : ps,
    lead_score: Math.max(primary.lead_score || 0, other.lead_score || 0),
    owner_id: primary.owner_id || other.owner_id || null,
    // First touch: the older contact's source.
    source: (olderOther ? other.source || primary.source : primary.source || other.source) || null,
    source_detail: (olderOther ? (other.source ? other.source_detail : primary.source_detail) : (primary.source ? primary.source_detail : other.source_detail)) ?? null,
  }
}

/* ── Tasks ────────────────────────────────────────────────────────────────── */

export type TaskBucket = 'overdue' | 'today' | 'upcoming' | 'no_date'

/** Bucket in the viewer's local time zone (browser / phone). */
export function taskBucket(dueAt: string | null | undefined, now: Date = new Date()): TaskBucket {
  if (!dueAt) return 'no_date'
  const due = new Date(dueAt)
  if (Number.isNaN(due.getTime())) return 'no_date'
  const endOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
  if (due.getTime() < now.getTime()) return 'overdue'
  if (due.getTime() < endOfToday.getTime()) return 'today'
  return 'upcoming'
}

export const REMIND_PRESETS = ['in_1h', 'tomorrow', 'in_3_days'] as const
export type RemindPreset = (typeof REMIND_PRESETS)[number]

/** "Remind me" quick picks: in 1 hour; tomorrow 09:00; in 3 days 09:00 (local time). */
export function remindPresetTime(preset: RemindPreset, now: Date = new Date()): Date {
  if (preset === 'in_1h') return new Date(now.getTime() + 3600_000)
  const days = preset === 'tomorrow' ? 1 : 3
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, 9, 0, 0, 0)
}

export const PRIORITY_RANK: Record<TaskPriority, number> = { urgent: 0, high: 1, normal: 2, low: 3 }

/** Open tasks: earliest due first (no date last), then priority. */
export function compareTasks(a: { due_at: string | null; priority: string }, b: { due_at: string | null; priority: string }): number {
  const da = a.due_at ? new Date(a.due_at).getTime() : Infinity
  const db = b.due_at ? new Date(b.due_at).getTime() : Infinity
  if (da !== db) return da - db
  return (PRIORITY_RANK[a.priority as TaskPriority] ?? 2) - (PRIORITY_RANK[b.priority as TaskPriority] ?? 2)
}

/* ── Mentions ─────────────────────────────────────────────────────────────── */
// Stored inline as @[Display name](user-uuid); shown as a chip.

const MENTION_RE = /@\[([^\]\n]{1,80})\]\(([0-9a-f-]{36})\)/gi

export function parseMentions(body: string): string[] {
  const out: string[] = []
  for (const m of Array.from(String(body || '').matchAll(MENTION_RE))) {
    const id = m[2].toLowerCase()
    if (isUuidLike(id) && !out.includes(id)) out.push(id)
  }
  return out.slice(0, 20)
}

export type NoteSegment = { kind: 'text'; text: string } | { kind: 'mention'; name: string; id: string }

export function splitMentions(body: string): NoteSegment[] {
  const s = String(body || '')
  const out: NoteSegment[] = []
  let last = 0
  for (const m of Array.from(s.matchAll(MENTION_RE))) {
    const at = m.index ?? 0
    if (at > last) out.push({ kind: 'text', text: s.slice(last, at) })
    out.push({ kind: 'mention', name: m[1], id: m[2].toLowerCase() })
    last = at + m[0].length
  }
  if (last < s.length) out.push({ kind: 'text', text: s.slice(last) })
  return out
}

/** Plain text of a note (mentions as "@Name"), e.g. for notifications. */
export const noteText = (body: string) => splitMentions(body).map(p => (p.kind === 'text' ? p.text : `@${p.name}`)).join('')

/* ── CRM list filters (saved views) ───────────────────────────────────────── */

export const VIEW_SORTS = ['created_desc', 'created_asc', 'name_asc', 'score_desc', 'updated_desc'] as const
export type ViewSort = (typeof VIEW_SORTS)[number]

export const FIELD_OPS = ['eq', 'contains', 'gt', 'lt', 'set', 'not_set'] as const
export type FieldOp = (typeof FIELD_OPS)[number]

export interface CrmFilter {
  search: string
  tags: string[]
  status: 'active' | 'blocked' | 'opted_out' | null
  lifecycle: LifecycleStage[]
  source: ContactSource[]
  /** user id, 'none' (unassigned) or null (anyone) */
  owner: string | null
  scoreMin: number | null
  scoreMax: number | null
  /** `also`: other ways the same value may be stored (set by the server, see fieldFilter). */
  field: { key: string; op: FieldOp; value: string; also?: string[] } | null
  // CRM insights & B2B (crm/insights-b2b; migrations 230, 231, 233)
  /** RFM segments (any of). */
  rfm: string[]
  /** Churn risk at least (0–100). */
  churnMin: number | null
  /** Company id or 'none'. */
  company: string | null
  /** Branch id or 'none'. */
  branch: string | null
}

export const EMPTY_FILTER: CrmFilter = {
  search: '', tags: [], status: null, lifecycle: [], source: [], owner: null, scoreMin: null, scoreMax: null, field: null,
  rfm: [], churnMin: null, company: null, branch: null,
}

const RFM_IDS: readonly string[] = ['champions', 'loyal', 'potential_loyalists', 'new_customers', 'promising', 'need_attention',
  'about_to_sleep', 'at_risk', 'cant_lose', 'hibernating', 'lost']

const strOf = (v: unknown): string => (Array.isArray(v) ? strOf(v[0]) : typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '')
const listOf = (v: unknown): string[] =>
  (Array.isArray(v) ? v.flatMap(x => (typeof x === 'string' ? x.split(',') : [])) : strOf(v).split(','))
    .map(x => x.trim()).filter(Boolean)

/** From a JSON body / saved view (camelCase) or a query string (snake_case). */
export function parseCrmFilter(src: Record<string, unknown> | null | undefined): CrmFilter {
  const s = src || {}
  const status = strOf(s.status)
  const num = (v: unknown) => {
    const t = strOf(v)
    if (t === '') return null
    const n = Number(t)
    return Number.isFinite(n) ? Math.min(100, Math.max(0, Math.round(n))) : null
  }
  const owner = strOf(s.owner)
  let field: CrmFilter['field'] = null
  const f = (s.field && typeof s.field === 'object' ? s.field : null) as Record<string, unknown> | null
  const fKey = f ? strOf(f.key) : strOf(s.field_key)
  const fOp = f ? strOf(f.op) : strOf(s.field_op)
  if (FIELD_KEY_RE.test(fKey) && (FIELD_OPS as readonly string[]).includes(fOp)) {
    field = { key: fKey, op: fOp as FieldOp, value: (f ? strOf(f.value) : strOf(s.field_value)).slice(0, 200) }
  }
  return {
    search: strOf(s.search).trim().slice(0, 100),
    tags: Array.from(new Set(listOf(s.tags).map(t => t.slice(0, 100)))).slice(0, 50),
    status: status === 'active' || status === 'blocked' || status === 'opted_out' ? status : null,
    lifecycle: Array.from(new Set(listOf(s.lifecycle).filter(isLifecycleStage))),
    source: Array.from(new Set(listOf(s.source).filter(isContactSource))),
    owner: owner === 'none' || isUuidLike(owner) ? owner : null,
    scoreMin: num(s.scoreMin ?? s.score_min),
    scoreMax: num(s.scoreMax ?? s.score_max),
    field,
    rfm: Array.from(new Set(listOf(s.rfm).filter(x => RFM_IDS.includes(x)))),
    churnMin: num(s.churnMin ?? s.churn_min),
    company: strOf(s.company) === 'none' || isUuidLike(strOf(s.company)) ? strOf(s.company) : null,
    branch: strOf(s.branch) === 'none' || isUuidLike(strOf(s.branch)) ? strOf(s.branch) : null,
  }
}

/** Query-string form of a filter (inverse of parseCrmFilter). */
export function crmFilterParams(f: CrmFilter): Record<string, string> {
  const p: Record<string, string> = {}
  if (f.search) p.search = f.search
  if (f.tags.length) p.tags = f.tags.join(',')
  if (f.status) p.status = f.status
  if (f.lifecycle.length) p.lifecycle = f.lifecycle.join(',')
  if (f.source.length) p.source = f.source.join(',')
  if (f.owner) p.owner = f.owner
  if (f.scoreMin !== null) p.score_min = String(f.scoreMin)
  if (f.scoreMax !== null) p.score_max = String(f.scoreMax)
  if (f.field) { p.field_key = f.field.key; p.field_op = f.field.op; p.field_value = f.field.value }
  if (f.rfm?.length) p.rfm = f.rfm.join(',')
  if (f.churnMin !== null && f.churnMin !== undefined) p.churn_min = String(f.churnMin)
  if (f.company) p.company = f.company
  if (f.branch) p.branch = f.branch
  return p
}

export function countActiveFilters(f: CrmFilter): number {
  return (f.search ? 1 : 0) + (f.tags.length ? 1 : 0) + (f.status ? 1 : 0) + (f.lifecycle.length ? 1 : 0)
    + (f.source.length ? 1 : 0) + (f.owner ? 1 : 0) + (f.scoreMin !== null || f.scoreMax !== null ? 1 : 0) + (f.field ? 1 : 0)
    + (f.rfm?.length ? 1 : 0) + (f.churnMin !== null && f.churnMin !== undefined ? 1 : 0) + (f.company ? 1 : 0) + (f.branch ? 1 : 0)
}
