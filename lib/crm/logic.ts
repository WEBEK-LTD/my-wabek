// CRM business rules as pure functions (no DB, no React): input validation,
// ordering, totals, activity diffs, plan-limit checks. Shared by the server lib,
// the API routes and the dashboard. Tested by lib/crm/logic.test.mjs
// (`node --experimental-strip-types --test lib/crm/`).
//
// Only type imports here, so the file also runs under Node's type stripping.
import type { CrmDeal, CrmStage, DealStatus, DealActivityType } from './types'

export const MAX_DEAL_VALUE = 999_999_999_999.99

/** Common ISO 4217 codes offered in the UI (the API accepts any 3-letter code). */
export const COMMON_CURRENCIES = [
  'USD', 'EUR', 'GBP', 'SAR', 'AED', 'EGP', 'MAD', 'DZD', 'TND', 'KWD', 'QAR', 'BHD', 'OMR', 'JOD',
  'LBP', 'IQD', 'TRY', 'INR', 'PKR', 'NGN', 'ZAR', 'BRL', 'MXN', 'CAD', 'AUD', 'CHF', 'JPY', 'CNY',
] as const

export type FieldError = { field: string; code: 'required' | 'invalid' | 'too_long' | 'out_of_range' }

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID_RE.test(v)

/**
 * Amount ≥ 0 with at most 2 decimals. Accepts numbers and amounts as people type them: "1,250.5", "1.250,50",
 * "1250,50", "1 250,5", "١٬٢٥٠٫٥". A single comma before exactly three digits separates thousands
 * ("1,250" → 1250); a single dot there ("1.250") is refused, because it can mean both.
 * The app follows the same rules (mobile/src/lib/deals.ts parseAmount).
 */
export function parseMoney(v: unknown): number | null {
  if (typeof v === 'number') {
    if (!Number.isFinite(v) || v < 0 || v > MAX_DEAL_VALUE) return null
    return Math.round(v * 100) / 100
  }
  if (typeof v !== 'string') return null
  const s = v.replace(/[\u0660-\u0669\u06F0-\u06F9]/g, d => String(d.charCodeAt(0) & 15)) // Arabic, Persian digits
    .replace(/[\u066C\u060C]/g, ',').replace(/\u066B/g, '.').replace(/\s/g, '')
  const at = Math.max(s.lastIndexOf(','), s.lastIndexOf('.'))
  // The last separator starts the decimals, unless it is used twice or is the comma of "1,250".
  const whole = at < 0 || s.indexOf(s[at]) < at || /^[1-9]\d{0,2},\d{3}$/.test(s)
  const int = whole ? s : s.slice(0, at), dec = whole ? '' : s.slice(at + 1)
  if (!/^(\d+|\d{1,3}(,\d{2,3})*,\d{3}|\d{1,3}(\.\d{3})+)$/.test(int) || !/^\d{0,2}$/.test(dec)) return null
  const n = Number(`${int.replace(/[,.]/g, '')}.${dec}`)
  return n <= MAX_DEAL_VALUE ? n : null
}

export function parseCurrency(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const s = v.trim().toUpperCase()
  return /^[A-Z]{3}$/.test(s) ? s : null
}

/** YYYY-MM-DD that is a real calendar date. */
export function parseDateOnly(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const s = v.trim().slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null
  const d = new Date(`${s}T00:00:00Z`)
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) return null
  return s
}

export function parseProbability(v: unknown): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN
  if (!Number.isFinite(n) || n < 0 || n > 100) return null
  return Math.round(n)
}

export function parseColor(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const s = v.trim()
  return /^#[0-9a-fA-F]{6}$/.test(s) ? s.toUpperCase() : null
}

/** Trimmed single-line text; null when empty. Control characters are dropped. */
export function cleanText(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null
  // eslint-disable-next-line no-control-regex
  const s = v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim()
  return s ? s.slice(0, max) : null
}

export interface DealInput {
  title?: string
  value?: number
  currency?: string
  probability?: number | null
  expected_close_date?: string | null
  owner_member_id?: string | null
  contact_id?: string | null
  conversation_id?: string | null
  pipeline_id?: string
  stage_id?: string
  source?: string
  notes?: string | null
  lost_reason?: string | null
}

/**
 * Validates a deal create (partial=false: title required) or update body.
 * Unknown fields are ignored; null clears an optional field.
 */
export function validateDealInput(body: Record<string, unknown>, partial: boolean):
  { ok: true; values: DealInput } | { ok: false; errors: FieldError[] } {
  const values: DealInput = {}
  const errors: FieldError[] = []
  const has = (k: string) => Object.prototype.hasOwnProperty.call(body, k) && body[k] !== undefined

  if (has('title') || !partial) {
    const t = cleanText(body.title, 1000)
    if (!t) errors.push({ field: 'title', code: 'required' })
    else if (t.length > 200) errors.push({ field: 'title', code: 'too_long' })
    else values.title = t
  }
  if (has('value')) {
    if (body.value === null || body.value === '') values.value = 0
    else {
      const m = parseMoney(body.value)
      if (m === null) errors.push({ field: 'value', code: 'invalid' })
      else values.value = m
    }
  }
  if (has('currency')) {
    const c = parseCurrency(body.currency)
    if (!c) errors.push({ field: 'currency', code: 'invalid' })
    else values.currency = c
  }
  if (has('probability')) {
    if (body.probability === null || body.probability === '') values.probability = null
    else {
      const p = parseProbability(body.probability)
      if (p === null) errors.push({ field: 'probability', code: 'out_of_range' })
      else values.probability = p
    }
  }
  if (has('expected_close_date')) {
    if (body.expected_close_date === null || body.expected_close_date === '') values.expected_close_date = null
    else {
      const d = parseDateOnly(body.expected_close_date)
      if (!d) errors.push({ field: 'expected_close_date', code: 'invalid' })
      else values.expected_close_date = d
    }
  }
  for (const k of ['owner_member_id', 'contact_id', 'conversation_id'] as const) {
    if (!has(k)) continue
    const v = body[k]
    if (v === null || v === '') values[k] = null
    else if (!isUuid(v)) errors.push({ field: k, code: 'invalid' })
    else values[k] = v
  }
  for (const k of ['pipeline_id', 'stage_id'] as const) {
    if (!has(k)) continue
    if (!isUuid(body[k])) errors.push({ field: k, code: 'invalid' })
    else values[k] = body[k] as string
  }
  if (has('source')) {
    const s = cleanText(body.source, 100)
    if (!s || s.length > 40) errors.push({ field: 'source', code: 'invalid' })
    else values.source = s.toLowerCase()
  }
  if (has('notes')) {
    if (body.notes === null) values.notes = null
    else if (typeof body.notes !== 'string') errors.push({ field: 'notes', code: 'invalid' })
    else if (body.notes.length > 10000) errors.push({ field: 'notes', code: 'too_long' })
    else values.notes = body.notes.trim() || null
  }
  if (has('lost_reason')) {
    if (body.lost_reason === null || body.lost_reason === '') values.lost_reason = null
    else {
      const r = cleanText(body.lost_reason, 1000)
      if (r && r.length > 500) errors.push({ field: 'lost_reason', code: 'too_long' })
      else values.lost_reason = r
    }
  }
  return errors.length ? { ok: false, errors } : { ok: true, values }
}

// ── Ordering ─────────────────────────────────────────────────────────────────
/**
 * A position between two neighbours in a column (fractional ordering: a move
 * rewrites one row). `before` = position of the card above, `after` = below.
 */
export function positionBetween(before: number | null | undefined, after: number | null | undefined): number {
  const b = typeof before === 'number' && Number.isFinite(before) ? before : null
  const a = typeof after === 'number' && Number.isFinite(after) ? after : null
  if (b === null && a === null) return 1024
  if (b === null) return (a as number) - 1024
  if (a === null) return b + 1024
  if (a <= b) return b + 1 / 1024 // inconsistent neighbours: keep it after `before`
  return (a + b) / 2
}

/** True when neighbouring positions got too close for doubles (time to renumber the column). */
export function needsRenumber(positions: number[]): boolean {
  const s = [...positions].sort((x, y) => x - y)
  for (let i = 1; i < s.length; i++) if (s[i] - s[i - 1] < 1e-6) return true
  return false
}

/** Move `id` inside an ordered id list to index `to` (stage / pipeline reorder). */
export function moveInList<T>(list: T[], from: number, to: number): T[] {
  const out = [...list]
  if (from < 0 || from >= out.length) return out
  const [item] = out.splice(from, 1)
  out.splice(Math.max(0, Math.min(to, out.length)), 0, item)
  return out
}

// ── Totals ───────────────────────────────────────────────────────────────────
export function effectiveProbability(deal: Pick<CrmDeal, 'probability' | 'status'>, stage?: Pick<CrmStage, 'probability'> | null): number {
  if (deal.status === 'won') return 100
  if (deal.status === 'lost') return 0
  if (typeof deal.probability === 'number') return deal.probability
  return stage?.probability ?? 0
}

/** Deals of one stage in one currency. Amounts of different currencies are never added together. */
export interface DealSum { stage_id: string; currency: string; count: number; value: number; weighted: number }

type SumDeal = Pick<CrmDeal, 'stage_id' | 'value' | 'currency' | 'probability' | 'status'>

/** `sums` with one deal more (`by` 1) or less (`by` -1). */
export function countDeal(sums: DealSum[], d: SumDeal, stages: Pick<CrmStage, 'id' | 'probability'>[], by: 1 | -1 = 1): DealSum[] {
  const v = (Number(d.value) || 0) * by
  const w = v * effectiveProbability(d, stages.find(s => s.id === d.stage_id)) / 100
  const at = sums.findIndex(s => s.stage_id === d.stage_id && s.currency === d.currency)
  const was = sums[at] || { stage_id: d.stage_id, currency: d.currency, count: 0, value: 0, weighted: 0 }
  const now = { ...was, count: was.count + by, value: round2(was.value + v), weighted: round2(was.weighted + w) }
  const out = at < 0 ? [...sums, now] : sums.map((s, i) => (i === at ? now : s))
  return out.filter(s => s.count > 0)
}

/** Number, value and probability-weighted value of deals, per stage and currency. */
export function dealSums(deals: SumDeal[], stages: Pick<CrmStage, 'id' | 'probability'>[]): DealSum[] {
  return deals.reduce<DealSum[]>((sums, d) => countDeal(sums, d, stages), [])
}

export interface CurrencyTotal { currency: string; count: number; value: number; weighted: number }

/** One total per currency: `main` first when it is there, then the currency most deals use. */
export function currencyTotals(sums: DealSum[], main: string): CurrencyTotal[] {
  const by = new Map<string, CurrencyTotal>()
  for (const s of sums) {
    const t = by.get(s.currency) || { currency: s.currency, count: 0, value: 0, weighted: 0 }
    by.set(s.currency, { ...t, count: t.count + s.count, value: round2(t.value + s.value), weighted: round2(t.weighted + s.weighted) })
  }
  return Array.from(by.values()).sort((a, b) => Number(b.currency === main) - Number(a.currency === main) || b.count - a.count || a.currency.localeCompare(b.currency))
}

export const round2 = (n: number) => Math.round(n * 100) / 100

// ── Activity diff ────────────────────────────────────────────────────────────
type DealSnapshot = Pick<CrmDeal, 'stage_id' | 'value' | 'currency' | 'status' | 'owner_member_id' | 'lost_reason'> & Partial<CrmDeal>

export interface ActivityDraft { type: DealActivityType; data: Record<string, unknown> }

const TRACKED_FIELDS = ['title', 'probability', 'expected_close_date', 'contact_id', 'conversation_id', 'source', 'notes', 'pipeline_id'] as const

/**
 * Activity rows for a change from `before` to `after`: stage / value / status /
 * owner changes get their own entry; other edited fields are grouped into one
 * `updated` entry. `stageName` resolves names for the stage entry.
 */
export function diffDealActivities(before: DealSnapshot, after: DealSnapshot, stageName?: (id: string) => string | undefined): ActivityDraft[] {
  const out: ActivityDraft[] = []
  if (before.stage_id !== after.stage_id) {
    out.push({ type: 'stage_changed', data: {
      from: before.stage_id, to: after.stage_id,
      from_name: stageName?.(before.stage_id) ?? null, to_name: stageName?.(after.stage_id) ?? null,
    } })
  }
  if (Number(before.value) !== Number(after.value) || before.currency !== after.currency) {
    out.push({ type: 'value_changed', data: { from: Number(before.value), to: Number(after.value), from_currency: before.currency, currency: after.currency } })
  }
  if (before.status !== after.status) {
    out.push({ type: 'status_changed', data: { from: before.status, to: after.status, ...(after.status === 'lost' && after.lost_reason ? { lost_reason: after.lost_reason } : {}) } })
  }
  if ((before.owner_member_id || null) !== (after.owner_member_id || null)) {
    out.push({ type: 'owner_changed', data: { from: before.owner_member_id || null, to: after.owner_member_id || null } })
  }
  const fields = TRACKED_FIELDS.filter(f => f in after && (before[f] ?? null) !== (after[f] ?? null))
  if (fields.length) out.push({ type: 'updated', data: { fields } })
  return out
}

// ── Status transitions ───────────────────────────────────────────────────────
/** Fields to write when a deal's status changes (closed_at, lost_reason). */
export function statusChange(to: DealStatus, lostReason: string | null | undefined, now = new Date()):
  { status: DealStatus; closed_at: string | null; lost_reason: string | null } {
  if (to === 'open') return { status: 'open', closed_at: null, lost_reason: null }
  return { status: to, closed_at: now.toISOString(), lost_reason: to === 'lost' ? (lostReason || null) : null }
}

// ── Plan limits ──────────────────────────────────────────────────────────────
/** -1 (or any negative) = unlimited; 0 = none allowed. */
export function limitAllows(limit: number, current: number, adding = 1): boolean {
  if (!Number.isFinite(limit) || limit < 0) return true
  return current + adding <= limit
}

/** A plan column as a limit: missing / non-numeric → `fallback`. */
export function planLimit(v: unknown, fallback: number): number {
  if (v === null || v === undefined || v === '') return fallback
  const n = parseInt(String(v), 10)
  return Number.isFinite(n) ? n : fallback
}

// ── Default pipeline (seeded on first use, in the account's language) ────────
const DEFAULT_PIPELINE: Record<string, { name: string; stages: [string, number, string][] }> = {
  en: { name: 'Sales pipeline', stages: [['New lead', 10, '#0EA5E9'], ['Qualified', 25, '#14B8A6'], ['Proposal sent', 50, '#EAB308'], ['Negotiation', 75, '#F97316'], ['Closing', 90, '#22C55E']] },
  ar: { name: 'مسار المبيعات', stages: [['عميل محتمل جديد', 10, '#0EA5E9'], ['مؤهَّل', 25, '#14B8A6'], ['تم إرسال العرض', 50, '#EAB308'], ['تفاوض', 75, '#F97316'], ['إغلاق', 90, '#22C55E']] },
  fr: { name: 'Pipeline des ventes', stages: [['Nouveau prospect', 10, '#0EA5E9'], ['Qualifié', 25, '#14B8A6'], ['Proposition envoyée', 50, '#EAB308'], ['Négociation', 75, '#F97316'], ['Conclusion', 90, '#22C55E']] },
  tr: { name: 'Satış hattı', stages: [['Yeni potansiyel', 10, '#0EA5E9'], ['Nitelikli', 25, '#14B8A6'], ['Teklif gönderildi', 50, '#EAB308'], ['Pazarlık', 75, '#F97316'], ['Kapanış', 90, '#22C55E']] },
}

export function defaultPipelineTemplate(lang: string | null | undefined) {
  const t = DEFAULT_PIPELINE[String(lang || 'en')] || DEFAULT_PIPELINE.en
  return { name: t.name, stages: t.stages.map(([name, probability, color], i) => ({ name, probability, color, position: i })) }
}

/** Default currency for a new account's pipeline from its country / language (best effort). */
export function defaultCurrency(country?: string | null): string {
  const map: Record<string, string> = {
    SA: 'SAR', AE: 'AED', EG: 'EGP', MA: 'MAD', DZ: 'DZD', TN: 'TND', KW: 'KWD', QA: 'QAR', BH: 'BHD', OM: 'OMR',
    JO: 'JOD', IQ: 'IQD', TR: 'TRY', GB: 'GBP', FR: 'EUR', DE: 'EUR', ES: 'EUR', IT: 'EUR', NL: 'EUR', BE: 'EUR', IN: 'INR',
  }
  return map[String(country || '').toUpperCase()] || 'USD'
}
