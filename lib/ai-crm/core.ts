// CRM AI business rules (pure: no I/O). Used by the server, the dashboard and
// the unit tests (tests/ai-crm). The model only proposes; everything it
// proposes is validated here against the account's catalog, slots, fields,
// guardrails and plan before anything is sent or changed.
import { withinWorkingHours, sanitizeWorkingHours, validTz, type WorkingHours } from '@/lib/appointments/core'
import { normalizeFieldValue, type FieldDefinition } from '@/lib/crm/core'
import { rankArticles } from '@/lib/crm-support/kb-search'
import { clamp01, extractJson, outText } from './safety'

// ── Features ──────────────────────────────────────────────────────────────────

export const AI_FEATURES = ['agent', 'summary', 'extraction', 'sentiment', 'transcription', 'translation', 'tone', 'coaching'] as const
export type AiFeature = (typeof AI_FEATURES)[number]

/** Plan flag + monthly limit column of each feature (migration 220). */
export const FEATURE_PLAN: Record<AiFeature, { flag: string; limit: string }> = {
  agent: { flag: 'allow_ai_agent', limit: 'max_ai_agent_actions_month' },
  summary: { flag: 'allow_ai_summary', limit: 'max_ai_summaries_month' },
  extraction: { flag: 'allow_ai_extraction', limit: 'max_ai_extractions_month' },
  sentiment: { flag: 'allow_ai_sentiment', limit: 'max_ai_sentiment_month' },
  transcription: { flag: 'allow_ai_transcription', limit: 'max_ai_transcriptions_month' },
  translation: { flag: 'allow_ai_translation', limit: 'max_ai_translations_month' },
  tone: { flag: 'allow_ai_tone', limit: 'max_ai_tone_builds_month' },
  coaching: { flag: 'allow_ai_coaching', limit: 'max_ai_coaching_month' },
}

/** -1 = unlimited; 0 = none. */
export const underLimit = (limit: number, used: number, adding = 1) => limit < 0 || used + adding <= limit

export function monthStart(d = new Date()): string {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString().slice(0, 10)
}

// ── Languages ─────────────────────────────────────────────────────────────────

export const LANG_NAMES: Record<string, string> = {
  en: 'English', ar: 'Arabic', fr: 'French', tr: 'Turkish', es: 'Spanish', de: 'German', it: 'Italian', pt: 'Portuguese',
  ru: 'Russian', ur: 'Urdu', hi: 'Hindi', id: 'Indonesian', ms: 'Malay', fa: 'Persian', bn: 'Bengali', zh: 'Chinese', nl: 'Dutch',
  pl: 'Polish', sv: 'Swedish', da: 'Danish', no: 'Norwegian', fi: 'Finnish', cs: 'Czech', hu: 'Hungarian', ro: 'Romanian', bg: 'Bulgarian', uk: 'Ukrainian',
  sr: 'Serbian', hr: 'Croatian', el: 'Greek', he: 'Hebrew', ja: 'Japanese', ko: 'Korean', vi: 'Vietnamese', th: 'Thai', tl: 'Tagalog', sw: 'Swahili',
  so: 'Somali', am: 'Amharic', ha: 'Hausa', ku: 'Kurdish', az: 'Azerbaijani', uz: 'Uzbek', kk: 'Kazakh', pa: 'Punjabi', ta: 'Tamil', te: 'Telugu', sq: 'Albanian', bs: 'Bosnian',
}
export const langName = (code: string | null | undefined) => LANG_NAMES[String(code || '').slice(0, 2).toLowerCase()] || 'the customer’s language'

/** ISO 639-1 code (2 letters) of a code ("tr", "pt-BR") or an English name ("turkish"), else null. */
export function normLang(v: unknown): string | null {
  const s = String(v || '').trim().toLowerCase()
  const byName = Object.entries(LANG_NAMES).find(([, n]) => s === n.toLowerCase() || s.startsWith(`${n.toLowerCase()} `))
  if (byName) return byName[0]
  return s.match(/^([a-z]{2})(?:[-_][a-z0-9]{2,8})*$/)?.[1] || null
}

// Everyday words that (nearly) only one of the languages has.
const COMMON_WORDS: Record<'en' | 'fr' | 'tr', Set<string>> = {
  en: new Set(('the is are was were you your yours they we our what how when where who why which price prices cost want need have has had hello thanks thank please can could would will do does did don\'t '
    + 'this that these those there here with without much many for from and but my it its i\'m i\'d i\'ll yes good morning evening delivery deliver shipping available buy order looking like know send tell about open close today tomorrow still any').split(' ')),
  fr: new Set(('bonjour bonsoir salut merci combien prix quel quelle quels quelles je vous nous votre vos notre avez êtes suis voudrais veux peux pouvez livraison commande commander disponible pour avec sans est-ce où oui plaît plait '
    + 'aujourd\'hui demain c\'est j\'ai taille acheter quand comment').split(' ')),
  tr: new Set('merhaba selam teşekkür teşekkürler nasıl nasılsınız fiyat fiyatı fiyatlar ne kaç kadar lütfen evet hayır var yok mı mi mu mü ve için istiyorum sipariş kargo ücret ücreti nerede bir bu tamam günaydın'.split(' ')),
}

/** Cheap guess from the script and everyday words (no model call). Null when unsure: Latin letters alone say nothing. */
export function guessLanguage(text: string): string | null {
  const s = String(text || '')
  const letters = s.replace(/[\s\d\p{P}\p{S}]/gu, '')
  if (letters.length < 2) return null
  const arabic = (letters.match(/[؀-ۿ]/g) || []).length
  if (arabic / letters.length > 0.5) return /[پچژگک]/.test(s) && !/[ة]/.test(s) ? 'fa' : 'ar'
  if (/[ğışİŞĞ]/.test(s)) return 'tr'
  const words = s.toLowerCase().replace(/[’`]/g, "'").match(/[\p{L}\p{N}]+(?:['-][\p{L}\p{N}]+)*/gu) || []
  const share = (Object.entries(COMMON_WORDS) as ['en' | 'fr' | 'tr', Set<string>][])
    .map(([lang, common]) => ({ lang, share: words.filter(w => common.has(w)).length / Math.max(1, words.length) })).sort((x, y) => y.share - x.share)
  return share[0].share >= 0.25 && share[0].share > share[1].share ? share[0].lang : null
}

// ── Agent: working hours ──────────────────────────────────────────────────────

export type HoursMode = 'always' | 'within' | 'outside'

/** Whether the agent answers now: always, only within the hours, or only outside them (after-hours agent). */
export function agentActiveNow(mode: HoursMode, hours: unknown, tz: string, now = Date.now()): boolean {
  if (mode === 'always') return true
  const wh: WorkingHours = sanitizeWorkingHours(hours)
  const zone = validTz(tz) ? tz : 'UTC'
  const inside = withinWorkingHours(now, 1, wh, zone)
  return mode === 'within' ? inside : !inside
}

// ── Agent: hand-off before the model runs (no cost) ───────────────────────────

export type HandoffReason = 'explicit_request' | 'vip' | 'angry' | 'low_confidence' | 'out_of_scope' | 'blocked_topic' | 'guardrail' | 'model_request' | 'injection' | 'daily_cap'

export interface PreHandoffInput {
  explicitRequest: boolean
  isVip: boolean
  sentiment: string | null
  handoffVip: boolean
  handoffNegative: boolean
  injection: boolean
  turnsToday: number
  maxTurnsPerDay: number
}

export function preHandoff(p: PreHandoffInput): HandoffReason | null {
  if (p.explicitRequest) return 'explicit_request'
  if (p.handoffVip && p.isVip) return 'vip'
  if (p.handoffNegative && p.sentiment === 'angry') return 'angry'
  if (p.injection) return 'injection'
  if (p.turnsToday >= p.maxTurnsPerDay) return 'daily_cap'
  return null
}

const MOOD_MS = 6 * 3600_000

/** The stored mood, unless it is old or a person of the team has answered since. */
export function currentMood(ins: { sentiment?: string | null; analyzed_at?: string | null } | null | undefined, lastHumanReply: string | null, now = Date.now()): string | null {
  const at = Date.parse(String(ins?.analyzed_at || ''))
  if (Number.isFinite(at) && (now - at > MOOD_MS || at < Date.parse(lastHumanReply || ''))) return null
  return ins?.sentiment || null
}

/** VIP: lifecycle stage `vip` or a `vip` tag. */
export function isVipContact(c: { lifecycle_stage?: string | null; tags?: unknown } | null | undefined): boolean {
  if (!c) return false
  if (c.lifecycle_stage === 'vip') return true
  return Array.isArray(c.tags) && c.tags.some(t => String(t).trim().toLowerCase() === 'vip')
}

// ── Agent: decision ───────────────────────────────────────────────────────────

export const AGENT_ACTIONS = ['set_field', 'book', 'send_product', 'send_quote', 'payment_link', 'create_deal', 'advance_deal'] as const
export type AgentActionType = (typeof AGENT_ACTIONS)[number]

export type AgentAction =
  | { type: 'set_field'; field: string; value: string }
  | { type: 'book'; service_id: string; start: string }
  | { type: 'send_product'; product_id: string }
  | { type: 'send_quote'; items: { product_id: string; quantity: number }[]; discount_pct: number }
  | { type: 'payment_link'; items: { product_id: string; quantity: number }[] }
  | { type: 'create_deal'; title: string; value: number | null }
  | { type: 'advance_deal'; stage_id: string }

export interface AgentCapabilities {
  can_book: boolean; can_send_products: boolean; can_send_quotes: boolean; can_payment_links: boolean; can_manage_deals: boolean
}

export interface AgentContext {
  capabilities: AgentCapabilities
  maxDiscountPct: number
  confidenceThreshold: number
  handoffLowConfidence: boolean
  allowedTopics: string[]
  blockedTopics: string[]
  products: Map<string, { name: string; price: number; currency: string; in_stock: boolean }>
  /** `${service_id}|YYYY-MM-DD HH:MM` (business time, as shown to the model) → start of the free slot (ISO). */
  slots: Map<string, string>
  /** Field keys the agent may fill (qualification fields). */
  fieldKeys: Set<string>
  stageIds: Set<string>
  hasOpenDeal: boolean
  /** All text the reply may rely on (KB, catalog, services, the conversation): used for the unsupported-number check. */
  groundingText: string
  /** Prices of the products and services: totals of them are fine too. */
  prices: number[]
}

export interface AgentDecision {
  reply: string
  language: string | null
  confidence: number
  topic: string
  intent: 'none' | 'low' | 'medium' | 'high'
  handoff: HandoffReason | null
  handoffNote: string
  actions: AgentAction[]
  rejected: { action: unknown; reason: string }[]
  flags: string[]
}

const INTENTS = ['none', 'low', 'medium', 'high'] as const
const isIntent = (v: unknown): v is AgentDecision['intent'] => (INTENTS as readonly unknown[]).includes(v)
const norm = (s: string) => s.trim().toLowerCase()

function items(raw: unknown, ctx: AgentContext): { product_id: string; quantity: number }[] | null {
  if (!Array.isArray(raw) || !raw.length) return null
  const out: { product_id: string; quantity: number }[] = []
  for (const it of raw.slice(0, 20)) {
    const id = String((it as Record<string, unknown>)?.product_id || '')
    const qty = Math.floor(Number((it as Record<string, unknown>)?.quantity ?? 1))
    const p = ctx.products.get(id)
    if (!p || !p.in_stock || !(qty >= 1 && qty <= 100)) return null
    out.push({ product_id: id, quantity: qty })
  }
  return out
}

/** Validates one proposed action. Returns the clean action or the rejection reason. */
export function validateAction(raw: unknown, ctx: AgentContext): { ok: true; action: AgentAction } | { ok: false; reason: string } {
  const a = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const c = ctx.capabilities
  switch (a.type) {
    case 'set_field': {
      const field = String(a.field || '')
      const value = outText(a.value, 300)
      if (!ctx.fieldKeys.has(field)) return { ok: false, reason: 'unknown_field' }
      if (!value) return { ok: false, reason: 'empty_value' }
      return { ok: true, action: { type: 'set_field', field, value } }
    }
    case 'book': {
      if (!c.can_book) return { ok: false, reason: 'capability_off' }
      const local = String(a.start || '').trim().match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})(?::00)?$/) // no time zone: it is copied from the list
      const start = local && ctx.slots.get(`${String(a.service_id || '')}|${local[1]} ${local[2]}`)
      if (!start) return { ok: false, reason: 'slot_not_offered' }
      return { ok: true, action: { type: 'book', service_id: String(a.service_id), start } }
    }
    case 'send_product': {
      if (!c.can_send_products) return { ok: false, reason: 'capability_off' }
      const id = String(a.product_id || '')
      if (!ctx.products.has(id)) return { ok: false, reason: 'unknown_product' }
      return { ok: true, action: { type: 'send_product', product_id: id } }
    }
    case 'send_quote': {
      if (!c.can_send_quotes) return { ok: false, reason: 'capability_off' }
      const list = items(a.items, ctx)
      if (!list) return { ok: false, reason: 'invalid_items' }
      const discount = Math.max(0, Number(a.discount_pct) || 0)
      if (discount > ctx.maxDiscountPct) return { ok: false, reason: 'discount_over_max' }
      return { ok: true, action: { type: 'send_quote', items: list, discount_pct: Math.round(discount * 100) / 100 } }
    }
    case 'payment_link': {
      if (!c.can_payment_links) return { ok: false, reason: 'capability_off' }
      const list = items(a.items, ctx)
      if (!list) return { ok: false, reason: 'invalid_items' }
      return { ok: true, action: { type: 'payment_link', items: list } }
    }
    case 'create_deal': {
      if (!c.can_manage_deals) return { ok: false, reason: 'capability_off' }
      if (ctx.hasOpenDeal) return { ok: false, reason: 'deal_exists' }
      const title = outText(a.title, 120)
      if (!title) return { ok: false, reason: 'empty_title' }
      const v = Number(a.value)
      return { ok: true, action: { type: 'create_deal', title, value: Number.isFinite(v) && v > 0 && v < 1e11 ? Math.round(v * 100) / 100 : null } }
    }
    case 'advance_deal': {
      if (!c.can_manage_deals) return { ok: false, reason: 'capability_off' }
      const id = String(a.stage_id || '')
      if (!ctx.stageIds.has(id)) return { ok: false, reason: 'unknown_stage' }
      return { ok: true, action: { type: 'advance_deal', stage_id: id } }
    }
    default:
      return { ok: false, reason: 'unknown_action' }
  }
}

const DIGITS: Record<string, string> = { '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9', '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4', '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9' }
export const latinDigits = (s: string) => s.replace(/[٠-٩۰-۹]/g, d => DIGITS[d] || d)

const CURRENCY = '(?:%|\\$|€|£|sar|egp|usd|aed|kwd|qar|bhd|omr|jod|mad|tnd|dzd|try|tl|eur|gbp|ر\\.?\\s?س|ج\\.?\\s?م|د\\.?\\s?إ|ريال|جنيه|درهم|دينار|ليرة|lira|riyal|pound|dollars?)'
const MONEY_AFTER = new RegExp(`(\\d[\\d.,]*)\\s?${CURRENCY}`, 'gi')
const MONEY_BEFORE = new RegExp(`(?:\\$|€|£|sar|egp|usd|aed|try|eur)\\s?(\\d[\\d.,]*)`, 'gi')

const numVal = (s: string) => {
  const n = Number(s.replace(/,(?=\d{3}\b)/g, '').replace(/,/g, '.'))
  return Number.isFinite(n) ? n : null
}

const cents = (n: number) => Math.round(n * 100)

/** Totals a customer may be told: 2–100 times a price, up to three known amounts together, and the same less a discount. */
function totalsOf(prices: number[], amounts: number[], discounts: number[]): (v: number) => boolean {
  const single = Array.from(new Set(prices.filter(p => p > 0).map(cents))).slice(0, 20)
  const known = Array.from(new Set([...single, ...amounts.filter(a => a > 0).map(cents)])).slice(0, 40)
  const multiple = (c: number) => single.some(p => c % p === 0 && c / p >= 2 && c / p <= 100)
  const sums = new Set<number>()
  // Several pieces of one product + another amount (delivery, a second product), or three amounts.
  const lines = [...known, ...single.flatMap(p => Array.from({ length: 9 }, (_, i) => p * (i + 2)))]
  for (const a of lines) for (const b of known) sums.add(a + b)
  for (let i = 0; i < known.length; i++) for (let j = i + 1; j < known.length; j++) for (let k = j + 1; k < known.length; k++) sums.add(known[i] + known[j] + known[k])
  const full = (c: number) => known.includes(c) || multiple(c) || sums.has(c)
  const all = [...known, ...Array.from(sums), ...single.flatMap(p => Array.from({ length: 99 }, (_, i) => p * (i + 2)))]
  return v => full(cents(v)) || discounts.some(d => d > 0 && d < 100 && all.some(c => {
    const less = c * (1 - d / 100), saved = c * d / 100
    return Math.abs(less - cents(v)) < 1 || Math.abs(saved - cents(v)) < 1
  }))
}

/**
 * Prices / percentages in the reply that appear nowhere in the grounding text and are no
 * total of known prices ("never promise what's not in KB/catalog").
 */
export function unsupportedAmounts(reply: string, grounding: string, prices: number[] = []): string[] {
  const r = latinDigits(String(reply || ''))
  const g = latinDigits(String(grounding || ''))
  const known = new Set<number>()
  for (const m of g.matchAll(/\d[\d.,]*/g)) { const v = numVal(m[0]); if (v !== null) known.add(v) }
  const amountsIn = (text: string, percent: boolean) => [MONEY_AFTER, MONEY_BEFORE].flatMap(re => Array.from(text.matchAll(re)))
    .filter(m => m[0].includes('%') === percent).flatMap(m => numVal(m[1]) ?? [])
  let isTotal: ((v: number) => boolean) | null = null
  const total = (v: number) => (isTotal ||= totalsOf(prices, amountsIn(g, false), amountsIn(r, true).filter(p => known.has(p))))(v)
  const out: string[] = []
  for (const re of [MONEY_AFTER, MONEY_BEFORE]) {
    for (const m of r.matchAll(re)) {
      const v = numVal(m[1])
      if (v !== null && v !== 0 && !known.has(v) && (m[0].includes('%') || !total(v))) out.push(m[0].trim())
    }
  }
  return Array.from(new Set(out))
}

/** Discount percentages mentioned in the reply above the allowed maximum. */
export function discountOverMax(reply: string, maxPct: number): number[] {
  const r = latinDigits(String(reply || ''))
  const out: number[] = []
  const re = /(\d{1,3}(?:[.,]\d+)?)\s?%|%\s?(\d{1,3})/g
  const word = /(discount|off|sale|promo|خصم|تخفيض|remise|réduction|promo|indirim)/i
  for (const m of r.matchAll(re)) {
    const v = numVal(m[1] || m[2] || '')
    const around = r.slice(Math.max(0, (m.index || 0) - 40), (m.index || 0) + m[0].length + 40)
    if (v !== null && v > maxPct && word.test(around)) out.push(v)
  }
  return out
}

/**
 * Parses the model's JSON answer and applies every guardrail. Never throws:
 * an unusable answer becomes a low-confidence hand-off.
 */
export function parseAgentDecision(rawText: string, ctx: AgentContext): AgentDecision {
  const j = extractJson(rawText)
  const flags: string[] = []
  if (!j) {
    return { reply: '', language: null, confidence: 0, topic: 'other', intent: 'none', handoff: 'low_confidence', handoffNote: 'unparseable', actions: [], rejected: [], flags: ['unparseable'] }
  }
  let reply = outText(j.reply, 1500)
  let confidence = clamp01(j.confidence, 0)
  const topic = outText(j.topic, 60).toLowerCase() || 'other'
  const intent = isIntent(j.intent) ? j.intent : 'none'
  let handoff: HandoffReason | null = null
  let handoffNote = outText(j.handoff_reason, 200)

  if (j.needs_human === true) handoff = 'model_request'

  // Topics
  const blocked = ctx.blockedTopics.map(norm).filter(Boolean)
  // The model judges the scope against the numbered lists (they may be in any language); the label is only a second look.
  if (Number(j.blocked_topic) > 0 || blocked.some(b => topic === b || topic.includes(b))) { handoff = handoff || 'blocked_topic'; flags.push('blocked_topic') }
  else if (ctx.allowedTopics.length && j.in_scope === false) { handoff = handoff || 'out_of_scope'; flags.push('out_of_scope') }

  // Actions
  const actions: AgentAction[] = []
  const rejected: { action: unknown; reason: string }[] = []
  for (const raw of (Array.isArray(j.actions) ? j.actions : []).slice(0, 8)) {
    const v = validateAction(raw, ctx)
    if (v.ok) actions.push(v.action)
    else rejected.push({ action: raw, reason: v.reason })
  }
  if (rejected.some(r => r.reason === 'discount_over_max' || r.reason === 'slot_not_offered' || r.reason === 'invalid_items')) {
    handoff = handoff || 'guardrail'; flags.push('rejected_action')
  }

  // Claims in the reply
  const over = discountOverMax(reply, ctx.maxDiscountPct)
  if (over.length) { handoff = handoff || 'guardrail'; flags.push('discount_promise') }
  const unsupported = unsupportedAmounts(reply, ctx.groundingText, ctx.prices)
  if (unsupported.length) { confidence = Math.max(0, confidence - 0.35); flags.push('unsupported_amount') }

  if (!reply && !handoff) { handoff = 'low_confidence'; flags.push('empty_reply') }
  if (!handoff && ctx.handoffLowConfidence && confidence < ctx.confidenceThreshold) handoff = 'low_confidence'
  if (handoff) { if (!handoffNote) handoffNote = flags.join(',') } else reply = reply.trim()

  return { reply, language: normLang(j.language), confidence, topic, intent, handoff, handoffNote, actions, rejected, flags }
}

export type ReviewMode = 'auto' | 'review' | 'actions_review'
/** A turn waits this long for a person; the conversation has moved on after that. */
export const REVIEW_HOURS = 24
/** Actions with consequences for the customer (money, bookings). */
export const CONSEQUENTIAL: readonly AgentActionType[] = ['book', 'send_quote', 'payment_link']

/** Whether this turn waits for a human before anything is sent. */
export function needsReview(mode: ReviewMode, actions: AgentAction[]): boolean {
  if (mode === 'review') return true
  if (mode === 'actions_review') return actions.some(a => CONSEQUENTIAL.includes(a.type))
  return false
}

// ── Insights: sentiment, intent, extracted fields ─────────────────────────────

export const SENTIMENTS = ['positive', 'neutral', 'negative', 'angry'] as const
export type Sentiment = (typeof SENTIMENTS)[number]
export type Intent = AgentDecision['intent']

export interface ExtractedField { key: string; value: string; confidence: number; evidence: string }
export interface Insight {
  sentiment: Sentiment | null; sentimentScore: number | null
  intent: Intent | null; intentScore: number | null
  reasons: string[]; language: string | null
  fields: ExtractedField[]
}

export function parseInsight(rawText: string): Insight | null {
  const j = extractJson(rawText)
  if (!j) return null
  const sentiment = (SENTIMENTS as readonly unknown[]).includes(j.sentiment) ? j.sentiment as Sentiment : null
  const ss = Number(j.sentiment_score)
  const intent = isIntent(j.intent) ? j.intent : null
  const is = Number(j.intent_score)
  const fields: ExtractedField[] = []
  for (const f of (Array.isArray(j.fields) ? j.fields : []).slice(0, 20)) {
    const o = (f && typeof f === 'object' ? f : {}) as Record<string, unknown>
    const key = String(o.key || '')
    const value = outText(o.value, 300)
    if (!/^[A-Za-z0-9_.-]{1,64}$/.test(key) || !value) continue
    fields.push({ key, value, confidence: clamp01(o.confidence, 0), evidence: outText(o.evidence, 200) })
  }
  return {
    sentiment,
    sentimentScore: Number.isFinite(ss) ? Math.max(-1, Math.min(1, Math.round(ss * 1000) / 1000)) : null,
    intent,
    intentScore: Number.isFinite(is) ? Math.max(0, Math.min(100, Math.round(is))) : null,
    reasons: (Array.isArray(j.reasons) ? j.reasons : []).map(r => outText(r, 140)).filter(Boolean).slice(0, 4),
    language: normLang(j.language),
    fields,
  }
}

const PRIORITY_RANK: Record<string, number> = { low: 0, normal: 1, high: 2, urgent: 3 }

/** Conversation priority the insight asks for (only ever raises it). */
export function routedPriority(current: string | null | undefined, ins: Pick<Insight, 'sentiment' | 'intent'>): 'high' | 'urgent' | null {
  const want = ins.sentiment === 'angry' ? 'urgent' : ins.sentiment === 'negative' || ins.intent === 'high' ? 'high' : null
  if (!want) return null
  return (PRIORITY_RANK[want] ?? 0) > (PRIORITY_RANK[String(current || 'normal')] ?? 1) ? want : null
}

// Built-in extraction targets besides the account's custom fields.
export const BUILTIN_FIELDS: Record<string, { label: string; type: 'email' | 'text' }> = {
  email: { label: 'Email', type: 'email' },
  name: { label: 'Name', type: 'text' },
}
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

/** Normalised value for a target field, or null when it does not fit the field. */
export function normalizeExtracted(key: string, value: string, def?: Pick<FieldDefinition, 'type' | 'options'> | null): string | null {
  const v = String(value || '').trim()
  if (!v) return null
  if (key === 'email') return EMAIL_RE.test(v) ? v.toLowerCase().slice(0, 200) : null
  if (key === 'name') return v.length <= 120 && !/\d{3,}/.test(v) ? v : null
  if (!def || def.type === 'file') return null
  const r = normalizeFieldValue(def, latinDigits(v))
  return r.ok ? r.value : null
}

export type ExtractMode = 'off' | 'suggest' | 'auto'

/**
 * What to do with an extracted value: skip it, suggest it to a person, or
 * apply it. Automatic filling never overwrites a value someone already set.
 */
export function decideFieldUpdate(p: { mode: ExtractMode; threshold: number; confidence: number; current: string | null | undefined; value: string }): 'skip' | 'suggest' | 'auto' {
  if (p.mode === 'off') return 'skip'
  const cur = String(p.current ?? '').trim()
  if (cur && cur.toLowerCase() === p.value.trim().toLowerCase()) return 'skip'
  if (p.confidence < 0.5) return 'skip'
  if (p.mode === 'auto' && !cur && p.confidence >= p.threshold) return 'auto'
  return 'suggest'
}

// ── Summaries ─────────────────────────────────────────────────────────────────

export interface SummaryOut { summary: string; nextStep: string; keyPoints: string[]; language: string | null }

export function parseSummary(rawText: string): SummaryOut | null {
  const j = extractJson(rawText)
  if (!j) return null
  const summary = outText(j.summary, 1200)
  if (!summary) return null
  return {
    summary,
    nextStep: outText(j.next_step, 300),
    keyPoints: (Array.isArray(j.key_points) ? j.key_points : []).map(k => outText(k, 160)).filter(Boolean).slice(0, 6),
    language: normLang(j.language),
  }
}

// ── Coaching ──────────────────────────────────────────────────────────────────

/** First-response speed → 0–100. */
export function speedScore(seconds: number | null | undefined): number | null {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds < 0) return null
  if (seconds <= 60) return 100
  if (seconds <= 300) return 90
  if (seconds <= 900) return 75
  if (seconds <= 3600) return 55
  if (seconds <= 4 * 3600) return 35
  if (seconds <= 24 * 3600) return 15
  return 5
}

export interface CoachingOut { tone: number; accuracy: number; upsellMissed: boolean; coaching: string; flags: string[] }

export function parseCoaching(rawText: string): CoachingOut | null {
  const j = extractJson(rawText)
  if (!j) return null
  const n = (v: unknown) => { const x = Number(v); return Number.isFinite(x) ? Math.max(0, Math.min(100, Math.round(x))) : null }
  const tone = n(j.tone_score), accuracy = n(j.accuracy_score)
  if (tone === null || accuracy === null) return null
  return {
    tone, accuracy, upsellMissed: j.upsell_missed === true,
    coaching: outText(j.coaching, 400),
    flags: (Array.isArray(j.flags) ? j.flags : []).map(f => outText(f, 40)).filter(Boolean).slice(0, 5),
  }
}

export function overallScore(speed: number | null, tone: number, accuracy: number, upsellMissed: boolean): number {
  const s = speed ?? 70
  return Math.max(0, Math.min(100, Math.round(0.25 * s + 0.35 * tone + 0.4 * accuracy - (upsellMissed ? 5 : 0))))
}

/** Average of numeric values (null when none). */
export function avg(xs: (number | null | undefined)[]): number | null {
  const v = xs.filter((x): x is number => typeof x === 'number' && Number.isFinite(x))
  return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : null
}

// ── Tone ("sounds like the owner") ────────────────────────────────────────────

export interface ToneExample { id: string; text: string; context: string | null }

/** The `k` past replies most similar to the customer's message (BM25 over the answered message + reply). */
export function selectToneExamples(query: string, examples: ToneExample[], k = 3): ToneExample[] {
  if (!examples.length) return []
  const hits = rankArticles(examples.map(e => ({ id: e.id, title: e.context || '', body: e.text })), query, { limit: k, minScore: 0 })
  const chosen = hits.map(h => examples.find(e => e.id === h.doc.id)!).filter(Boolean)
  for (const e of examples) { if (chosen.length >= k) break; if (!chosen.includes(e)) chosen.push(e) }
  return chosen.slice(0, k)
}

export interface ToneProfileOut { summary: string; traits: Record<string, string> }

export function parseToneProfile(rawText: string): ToneProfileOut | null {
  const j = extractJson(rawText)
  if (!j) return null
  const summary = outText(j.summary, 800)
  if (!summary) return null
  const traits: Record<string, string> = {}
  const t = (j.traits && typeof j.traits === 'object' ? j.traits : {}) as Record<string, unknown>
  for (const k of ['formality', 'length', 'emoji', 'greeting', 'sign_off', 'languages', 'phrases']) {
    const v = outText(t[k], 160)
    if (v) traits[k] = v
  }
  return { summary, traits }
}

/** Prompt block that makes a reply sound like the owner. */
export function toneBlock(profile: { summary: string; traits: Record<string, string> } | null, examples: ToneExample[]): string {
  if (!profile) return ''
  const traits = Object.entries(profile.traits).map(([k, v]) => `- ${k.replace('_', ' ')}: ${v}`).join('\n')
  const ex = examples.map((e, i) => `Example ${i + 1}${e.context ? ` (answering: "${e.context.slice(0, 160)}")` : ''}: "${e.text.slice(0, 400)}"`).join('\n')
  return `WRITING STYLE — write like the business owner (style only; never copy facts, prices or promises from the examples):\n${profile.summary}${traits ? `\n${traits}` : ''}${ex ? `\n${ex}` : ''}`
}
