// CRM quick wins — pure business logic (no imports, no I/O).
// Unit tests: `node --test --experimental-strip-types lib/crm-qw/logic.test.ts`.
//
// Everything that decides something (how risky an order is, which open order a
// payment receipt belongs to, whether a receipt may be marked paid without a
// human, ROI maths) lives here so it can be tested without a database. What a
// customer's reply means: ./cod-reply.

/* ── Phones ──────────────────────────────────────────────────────────────── */

const ARABIC_DIGITS: Record<string, string> = {
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
  '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4', '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9',
}

/** Arabic-Indic / Persian digits → ASCII digits. */
export function asciiDigits(s: string): string {
  return s.replace(/[٠-٩۰-۹]/g, d => ARABIC_DIGITS[d] || d)
}

/**
 * International phone as digits only (E.164 without "+"), or null. A leading
 * "00" is an international prefix. Local numbers (leading 0) are only
 * accepted with a default country code.
 */
export function normalizePhone(raw: unknown, defaultCountryCode?: string | null): string | null {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null
  let s = asciiDigits(String(raw)).trim()
  // WhatsApp JIDs
  s = s.replace(/@.*$/, '')
  const plus = s.startsWith('+')
  let d = s.replace(/\D/g, '')
  if (!d) return null
  if (!plus && d.startsWith('00')) d = d.slice(2)
  else if (!plus && d.startsWith('0')) {
    const cc = String(defaultCountryCode || '').replace(/\D/g, '')
    if (!cc) return null
    d = cc + d.replace(/^0+/, '')
  }
  if (d.length < 8 || d.length > 15) return null
  return d
}

/* ── COD replies ─────────────────────────────────────────────────────────── */

export type CodAction = 'confirm' | 'cancel' | 'reschedule'

/** `cod:<order id>:<action>` button payload (Cloud API interactive + template quick replies). */
export function codPayload(orderId: string, action: CodAction): string {
  return `cod:${orderId}:${action}`
}

export function parseCodPayload(payload: unknown): { orderId: string; action: CodAction } | null {
  if (typeof payload !== 'string') return null
  const m = payload.match(/^cod:([0-9a-f-]{36}):(confirm|cancel|reschedule)$/i)
  return m ? { orderId: m[1].toLowerCase(), action: m[2].toLowerCase() as CodAction } : null
}

/* ── Fake-order signals ──────────────────────────────────────────────────── */

export interface RiskInput {
  blocklisted: boolean
  priorCancelled: number
  priorNoAnswer: number
  priorConfirmed: number
  ordersLast24h: number
  phoneValid: boolean
  total: number
  /** Average order total of the account (0 = unknown). */
  avgTotal: number
}
export type RiskReason = 'blocklist' | 'prior_cancels' | 'prior_no_answer' | 'many_orders_today' | 'invalid_phone' | 'unusual_total' | 'trusted_customer'
export interface RiskResult { score: number; level: 'low' | 'medium' | 'high'; reasons: RiskReason[] }

export function scoreOrderRisk(i: RiskInput): RiskResult {
  const reasons: RiskReason[] = []
  let score = 0
  if (i.blocklisted) { score += 100; reasons.push('blocklist') }
  if (!i.phoneValid) { score += 40; reasons.push('invalid_phone') }
  if (i.priorCancelled > 0) { score += Math.min(50, 25 * i.priorCancelled); reasons.push('prior_cancels') }
  if (i.priorNoAnswer > 0) { score += Math.min(40, 15 * i.priorNoAnswer); reasons.push('prior_no_answer') }
  if (i.ordersLast24h >= 3) { score += 25; reasons.push('many_orders_today') }
  if (i.avgTotal > 0 && i.total > i.avgTotal * 4) { score += 15; reasons.push('unusual_total') }
  if (i.priorConfirmed >= 2 && i.priorCancelled === 0 && i.priorNoAnswer === 0 && !i.blocklisted) {
    score -= 20; reasons.push('trusted_customer')
  }
  score = Math.max(0, Math.min(100, score))
  const level = score >= 60 ? 'high' : score >= 30 ? 'medium' : 'low'
  return { score, level, reasons }
}

/* ── Money ───────────────────────────────────────────────────────────────── */

export interface Money { currency: string; amount: number }

const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0 }
const round2 = (n: number) => Math.round(n * 100) / 100

/** Totals per currency, `main` first (it also takes the amounts without a currency). Different currencies are never added. */
export function moneyTotals(rows: { currency?: string | null; amount: unknown }[], main = ''): Money[] {
  const sums = new Map<string, number>()
  for (const r of rows) sums.set(r.currency || main, (sums.get(r.currency || main) || 0) + num(r.amount))
  // Three decimals: the smallest unit of KWD, BHD, OMR and others.
  return Array.from(sums, ([currency, amount]) => ({ currency, amount: Math.round(amount * 1000) / 1000 })).filter(m => m.amount)
    .sort((a, b) => Number(b.currency === main) - Number(a.currency === main) || b.amount - a.amount)
}

/* ── COD KPIs ────────────────────────────────────────────────────────────── */

export interface KpiOrder { status: string; total: number | string | null; currency?: string | null; sent_at?: string | null }
export interface CodKpis {
  orders: number; sent: number; confirmed: number; cancelled: number; noAnswer: number; awaiting: number; flagged: number; failed: number
  /** confirmed / (confirmed + cancelled + no answer); null without any decided order. */
  confirmationRate: number | null
  /** In the account's currency; the totals list every currency. */
  confirmedValue: number; cancelledValue: number
  confirmedTotals: Money[]; cancelledTotals: Money[]
  /** Shipping cost not spent on orders that were cancelled or never answered. */
  moneySaved: number
}

export function codKpis(orders: KpiOrder[], costPerFailedDelivery: number, currency = ''): CodKpis {
  const k: CodKpis = { orders: 0, sent: 0, confirmed: 0, cancelled: 0, noAnswer: 0, awaiting: 0, flagged: 0, failed: 0, confirmationRate: null, confirmedValue: 0, cancelledValue: 0, confirmedTotals: [], cancelledTotals: [], moneySaved: 0 }
  const totals = (statuses: string[]) => moneyTotals(orders.filter(o => statuses.includes(o.status)).map(o => ({ currency: o.currency, amount: o.total })), currency)
  for (const o of orders) {
    k.orders++
    if (o.sent_at) k.sent++
    switch (o.status) {
      case 'confirmed': case 'rescheduled': k.confirmed++; break
      case 'cancelled': k.cancelled++; break
      case 'no_answer': k.noAnswer++; break
      case 'awaiting_reply': case 'reschedule_requested': case 'pending': k.awaiting++; break
      case 'flagged': k.flagged++; break
      case 'failed': k.failed++; break
    }
  }
  const decided = k.confirmed + k.cancelled + k.noAnswer
  k.confirmationRate = decided ? Math.round((k.confirmed / decided) * 1000) / 10 : null
  k.moneySaved = round2((k.cancelled + k.noAnswer) * Math.max(0, num(costPerFailedDelivery)))
  k.confirmedTotals = totals(['confirmed', 'rescheduled'])
  k.cancelledTotals = totals(['cancelled', 'no_answer'])
  k.confirmedValue = k.confirmedTotals.find(m => m.currency === currency)?.amount || 0
  k.cancelledValue = k.cancelledTotals.find(m => m.currency === currency)?.amount || 0
  return k
}

/* ── Payment receipts ────────────────────────────────────────────────────── */

export interface ReceiptExtraction {
  is_receipt: boolean
  amount: number | null
  currency: string | null
  paid_at: string | null     // ISO date or date-time
  sender_name: string | null
  sender_account: string | null
  recipient_name: string | null
  reference: string | null
  provider: string | null    // InstaPay, Vodafone Cash, bank name …
  confidence: number         // 0..1 — model's own reading confidence
}

const str = (v: unknown, max = 200): string | null => {
  if (v === null || v === undefined) return null
  const s = String(v).trim()
  return s && s.toLowerCase() !== 'null' && s.toLowerCase() !== 'unknown' ? s.slice(0, max) : null
}

/** Amount from "1,250.50", "1.250,50", "EGP 1 250", "١٢٥٠". */
export function parseAmount(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) && v > 0 ? Math.round(v * 100) / 100 : null
  if (typeof v !== 'string') return null
  let s = asciiDigits(v).replace(/[٬]/g, ',').replace(/[٫]/g, '.').replace(/[^\d.,]/g, '')
  if (!s) return null
  const lastDot = s.lastIndexOf('.'), lastComma = s.lastIndexOf(',')
  if (lastDot >= 0 && lastComma >= 0) {
    // the later separator is the decimal one
    s = lastDot > lastComma ? s.replace(/,/g, '') : s.replace(/\./g, '').replace(',', '.')
  } else if (lastComma >= 0) {
    // "1,250" thousands vs "12,50" decimals
    const parts = s.split(',')
    s = parts.slice(1).every(p => p.length === 3)
      ? parts.join('')
      : parts.slice(0, -1).join('') + '.' + parts[parts.length - 1]
  } else if (s.split('.').length > 2) {
    s = s.replace(/\./g, '')
  }
  const n = parseFloat(s)
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null
}

/** The model's JSON answer (may be wrapped in prose / code fences) → a safe extraction. */
export function parseReceiptJson(text: unknown): ReceiptExtraction | null {
  if (typeof text !== 'string') return null
  const start = text.indexOf('{'), end = text.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  let raw: Record<string, unknown>
  try { raw = JSON.parse(text.slice(start, end + 1)) } catch { return null }
  if (!raw || typeof raw !== 'object') return null
  const conf = Number(raw.confidence)
  const currency = str(raw.currency, 8)
  let paidAt = str(raw.paid_at || raw.date, 40)
  if (paidAt && Number.isNaN(Date.parse(paidAt))) paidAt = null
  return {
    is_receipt: raw.is_receipt !== false,
    amount: parseAmount(raw.amount),
    currency: currency ? currency.toUpperCase() : null,
    paid_at: paidAt,
    sender_name: str(raw.sender_name),
    sender_account: str(raw.sender_account, 80),
    recipient_name: str(raw.recipient_name),
    reference: str(raw.reference, 120),
    provider: str(raw.provider, 80),
    confidence: Number.isFinite(conf) ? Math.max(0, Math.min(1, conf)) : 0,
  }
}

export interface ReceiptCandidate {
  id: string
  order_number: string | null
  external_id?: string | null
  total: number | string
  currency: string | null
  contact_id: string | null
  customer_name: string | null
  created_at: string
}

export interface CandidateScore { orderId: string; score: number; reasons: string[] }
export interface MatchResult { best: CandidateScore | null; ranked: CandidateScore[]; ambiguous: boolean }

function nameTokens(s: string | null | undefined): string[] {
  return String(s || '').toLowerCase().split(/[^\p{L}]+/u).filter(w => w.length >= 3)
}

const isoCurrency = (c: string | null | undefined) => (/^[a-z]{3}$/i.test(c || '') ? String(c).toUpperCase() : '')

/**
 * Scores every open order against a receipt. Amount is the main signal (only
 * when the currencies do not contradict each other); the same customer,
 * timing, an order number in the transfer reference and the sender's name add
 * to it. Score 0..1.
 */
export function matchReceipt(
  r: Pick<ReceiptExtraction, 'amount' | 'currency' | 'paid_at' | 'reference' | 'sender_name'>,
  candidates: ReceiptCandidate[],
  ctx: { contactId: string | null; receivedAt: string },
): MatchResult {
  const ranked: CandidateScore[] = []
  const when = Date.parse(r.paid_at || '') || Date.parse(ctx.receivedAt)
  const paidIn = isoCurrency(r.currency)
  for (const c of candidates) {
    const reasons: string[] = []
    let s = 0
    const total = num(c.total)
    const orderIn = isoCurrency(c.currency)
    if (paidIn && orderIn && paidIn !== orderIn) reasons.push('currency_differs')
    else if (r.amount && total > 0) {
      const diff = Math.abs(r.amount - total) / total
      if (diff <= 0.005) { s += 0.55; reasons.push('amount_exact') }
      else if (diff <= 0.02) { s += 0.3; reasons.push('amount_close') }
      else if (r.amount < total) { s += 0; reasons.push('amount_partial') }
    }
    if (ctx.contactId && c.contact_id === ctx.contactId) { s += 0.25; reasons.push('same_customer') }
    const created = Date.parse(c.created_at)
    if (Number.isFinite(when) && Number.isFinite(created)) {
      const h = (when - created) / 3600000
      if (h >= -2 && h <= 72) { s += 0.1; reasons.push('timing') }
    }
    const ref = String(r.reference || '').toLowerCase()
    const ids = [c.order_number, c.external_id].filter(Boolean).map(x => String(x).toLowerCase().replace(/^#/, ''))
    if (ref && ids.some(id => id.length >= 3 && ref.includes(id))) { s += 0.2; reasons.push('reference') }
    if (paidIn && paidIn === orderIn) s += 0.03
    const sender = nameTokens(r.sender_name), cust = nameTokens(c.customer_name)
    if (sender.length && cust.some(w => sender.includes(w))) { s += 0.07; reasons.push('sender_name') }
    ranked.push({ orderId: c.id, score: Math.min(1, Math.round(s * 1000) / 1000), reasons })
  }
  ranked.sort((a, b) => b.score - a.score)
  const best = ranked[0] && ranked[0].score >= 0.3 ? ranked[0] : null
  const ambiguous = !!best && !!ranked[1] && best.score - ranked[1].score < 0.1
  return { best, ranked: ranked.slice(0, 5), ambiguous }
}

/** Never auto-mark paid below this, whatever the account setting says. */
export const AUTO_MATCH_FLOOR = 0.8

export function receiptConfidence(extraction: number, match: number): number {
  return Math.round(Math.max(0, Math.min(1, extraction)) * Math.max(0, Math.min(1, match)) * 1000) / 1000
}

export function decideReceipt(p: {
  isReceipt: boolean; amount: number | null; match: MatchResult; extractionConfidence: number
  autoMarkPaid: boolean; autoThreshold: number
  /** Another receipt of the account shows the same payment. */
  duplicate?: boolean
}): { status: 'auto_matched' | 'needs_review' | 'unreadable'; confidence: number } {
  if (!p.isReceipt || !p.amount) return { status: 'unreadable', confidence: 0 }
  const confidence = p.match.best ? receiptConfidence(p.extractionConfidence, p.match.best.score) : 0
  const threshold = Math.max(AUTO_MATCH_FLOOR, Math.min(1, p.autoThreshold || 0))
  const exact = !!p.match.best?.reasons.includes('amount_exact')
  if (p.autoMarkPaid && !p.duplicate && p.match.best && !p.match.ambiguous && exact && confidence >= threshold) {
    return { status: 'auto_matched', confidence }
  }
  return { status: 'needs_review', confidence }
}

/* ── Tracked links ───────────────────────────────────────────────────────── */

export const LINK_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'

export function newLinkCode(rand: () => number = Math.random, len = 6): string {
  let s = ''
  for (let i = 0; i < len; i++) s += LINK_CODE_ALPHABET[Math.floor(rand() * LINK_CODE_ALPHABET.length) % LINK_CODE_ALPHABET.length]
  return s
}

/** Text the customer sends: the link's message + a short tag that identifies the source. */
export function prefilledWithTag(text: string | null | undefined, code: string): string {
  const base = String(text || '').trim()
  return base ? `${base} (ref ${code})` : `ref ${code}`
}

export function waMeUrl(phoneDigits: string, text: string): string {
  return `https://wa.me/${phoneDigits.replace(/\D/g, '')}?text=${encodeURIComponent(text)}`
}

/** The link code found in a message ("… (ref AB3XK9)"), upper-cased; null when none. */
export function extractLinkRef(text: unknown): string | null {
  if (typeof text !== 'string') return null
  const m = asciiDigits(text).match(/(?:^|[\s(\[#])ref[\s:#-]*([A-Za-z2-9]{6,8})(?![A-Za-z0-9])/i)
  if (!m) return null
  const code = m[1].toUpperCase()
  return [...code].every(ch => LINK_CODE_ALPHABET.includes(ch)) ? code : null
}

/* ── Click-to-WhatsApp referral ──────────────────────────────────────────── */

export interface Referral {
  source_type: string | null; source_id: string | null; source_url: string | null
  headline: string | null; body: string | null; media_type: string | null; media_url: string | null; ctwa_clid: string | null
}

/** Cloud API `messages[].referral` → stored fields (all optional, trimmed). Null when absent. */
export function parseReferral(raw: unknown): Referral | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const out: Referral = {
    source_type: str(r.source_type, 20),
    source_id: str(r.source_id, 64),
    source_url: str(r.source_url, 500),
    headline: str(r.headline, 300),
    body: str(r.body, 1000),
    media_type: str(r.media_type, 20),
    media_url: str(r.image_url || r.video_url || r.thumbnail_url, 500),
    ctwa_clid: str(r.ctwa_clid, 200),
  }
  return out.source_id || out.source_url || out.ctwa_clid ? out : null
}

/* ── ROI ─────────────────────────────────────────────────────────────────── */

export interface RoiInput { key: string; leads: number; conversions: number; revenue: number; cost: number }
export interface RoiRow extends RoiInput {
  conversionRate: number | null   // %
  cpl: number | null              // cost per lead
  cpa: number | null              // cost per conversion
  roas: number | null             // revenue / cost
  roi: number | null              // (revenue - cost) / cost, %
}

export function roiRow(i: RoiInput): RoiRow {
  const r2 = (n: number) => Math.round(n * 100) / 100
  return {
    ...i,
    conversionRate: i.leads ? r2((i.conversions / i.leads) * 100) : null,
    cpl: i.cost > 0 && i.leads ? r2(i.cost / i.leads) : null,
    cpa: i.cost > 0 && i.conversions ? r2(i.cost / i.conversions) : null,
    roas: i.cost > 0 ? r2(i.revenue / i.cost) : null,
    roi: i.cost > 0 ? r2(((i.revenue - i.cost) / i.cost) * 100) : null,
  }
}

export interface MoneyRoiRow extends RoiRow { revenueTotals: Money[]; costTotals: Money[] }

/**
 * The same with sales and spend in any currencies. `revenue` and `cost` are the
 * part in the report's `currency`, the totals list every currency. A cost per
 * lead needs all the spend in one currency; ROAS and ROI also the sales in that one.
 */
export function moneyRoiRow(i: { key: string; leads: number; conversions: number; sales: Money[]; spend: Money[] }, currency: string): MoneyRoiRow {
  const revenueTotals = moneyTotals(i.sales, currency), costTotals = moneyTotals(i.spend, currency)
  const part = (totals: Money[]) => totals.find(m => m.currency === currency)?.amount || 0
  const spent = costTotals.length === 1 ? costTotals[0] : null
  const comparable = !!spent && revenueTotals.every(m => m.currency === spent.currency)
  return {
    ...roiRow({ key: i.key, leads: i.leads, conversions: i.conversions, revenue: comparable ? revenueTotals[0]?.amount || 0 : 0, cost: spent?.amount || 0 }),
    ...(comparable ? {} : { roas: null, roi: null }),
    revenue: part(revenueTotals), cost: part(costTotals), revenueTotals, costTotals,
  }
}

/** Part of a cost period that falls inside [from, to] (dates as YYYY-MM-DD), pro rata by days. */
export function proratedCost(cost: { amount: number | string; period_start: string; period_end: string }, from: string, to: string): number {
  const day = 86400000
  const s = Date.parse(cost.period_start + 'T00:00:00Z'), e = Date.parse(cost.period_end + 'T00:00:00Z') + day
  const f = Date.parse(from + 'T00:00:00Z'), t = Date.parse(to + 'T00:00:00Z') + day
  if (![s, e, f, t].every(Number.isFinite) || e <= s) return 0
  const overlap = Math.max(0, Math.min(e, t) - Math.max(s, f))
  return Math.round((num(cost.amount) * overlap / (e - s)) * 100) / 100
}

/* ── Messages ────────────────────────────────────────────────────────────── */

/** {{name}} placeholders; unknown ones become empty. */
export function renderTemplate(tpl: string, vars: Record<string, string | number | null | undefined>): string {
  return String(tpl || '').replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k) => {
    const v = vars[k]
    return v === null || v === undefined ? '' : String(v)
  }).replace(/[ \t]+\n/g, '\n').trim()
}

export function formatMoney(amount: number | string | null | undefined, currency: string | null | undefined): string {
  const n = num(amount)
  const fixed = Number.isInteger(n) ? String(n) : n.toFixed(2)
  return currency ? `${fixed} ${currency}` : fixed
}
