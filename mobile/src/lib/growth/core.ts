// Growth, marketing, portal and partner screens (track M3): pure helpers with
// no React Native imports, unit-tested in tests/mobile-growth/core.test.ts.
// Each mirrors a rule of the server so the app shows what the server will do;
// the server still decides.

import { latinDigits } from '../digits'

export type Tone = 'neutral' | 'success' | 'danger' | 'warning' | 'brand' | 'violet'

// ── Quotes (lib/growth/quotes.ts) ────────────────────────────────────────────

export type QuoteStatus = 'draft' | 'sent' | 'viewed' | 'accepted' | 'declined' | 'expired'
export const QUOTE_FILTERS = ['all', 'draft', 'sent', 'viewed', 'accepted', 'declined', 'expired'] as const
export type QuoteFilter = (typeof QUOTE_FILTERS)[number]

export const QUOTE_TONE: Record<QuoteStatus, Tone> = {
  draft: 'neutral', sent: 'brand', viewed: 'violet', accepted: 'success', declined: 'danger', expired: 'warning',
}

/** The customer has answered: the quote can no longer be edited or sent. */
export const quoteDecided = (s: string) => s === 'accepted' || s === 'declined'

export interface QuoteLine { name: string; qty: number; unit_price: number }

const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100
/** Three decimals, for the currencies that have them; the server rounds to the quote's currency. */
const round3 = (n: number) => Math.round((Number(n) || 0) * 1000) / 1000

/** Parses a typed amount ("1,250.5", "12,5" or "\u0661\u0662\u0665") into a number; NaN when it is not one. */
export function parseAmount(v: string): number {
  const typed = latinDigits(v).replace(/\s/g, '')
  // One comma that cannot separate thousands is a decimal comma.
  const western = /^-?\d+,\d+$/.test(typed) && !/^-?[1-9]\d{0,2},\d{3}$/.test(typed) ? typed.replace(',', '.') : typed.replace(/,/g, '')
  if (!/^-?\d+(\.\d+)?$/.test(western)) return NaN
  return Number(western)
}

/** Lines the server will keep (a name, qty > 0, price ≥ 0) and their total before tax. */
export function quoteLines(lines: { name: string; qty: string; price: string }[]): { items: QuoteLine[]; total: number; invalid: number } {
  const items: QuoteLine[] = []
  let invalid = 0
  for (const l of lines) {
    const name = l.name.trim()
    if (!name && !l.qty.trim() && !l.price.trim()) continue
    const qty = l.qty.trim() ? parseAmount(l.qty) : 1
    const price = parseAmount(l.price)
    if (!name || !Number.isFinite(qty) || qty <= 0 || !Number.isFinite(price) || price < 0) { invalid++; continue }
    items.push({ name: name.slice(0, 200), qty, unit_price: round3(price) })
  }
  return { items, total: round3(items.reduce((s, i) => s + i.qty * i.unit_price, 0)), invalid }
}

/** Digits of a phone number (the server keeps digits only). */
export const phoneDigits = (v: string | null | undefined) => latinDigits(v).replace(/\D/g, '')

// ── Loyalty (lib/growth/loyalty.ts) ─────────────────────────────────────────

/** Signed points for an adjustment: "add" keeps the sign positive, "remove" negative. 0 when invalid. */
export function adjustPoints(raw: string, mode: 'add' | 'remove'): number {
  const n = Math.trunc(parseAmount(raw))
  if (!Number.isFinite(n) || n <= 0 || n > 1e6) return 0
  return mode === 'remove' ? -n : n
}

export const LOYALTY_KINDS = ['earn', 'redeem', 'adjust', 'referral', 'signup', 'expire'] as const

// ── Email marketing (lib/email-marketing) ───────────────────────────────────

export interface EmailStats { total: number; queued: number; sent: number; failed: number; bounced: number; complained: number; unsubscribed: number; opened: number; clicked: number }

export const EMAIL_TONE: Record<string, Tone> = {
  draft: 'neutral', scheduled: 'brand', sending: 'violet', paused_limit: 'warning', sent: 'success', cancelled: 'neutral', failed: 'danger',
}

/** Delivered = sent minus bounces; open / click rates are of delivered mail (null before any). */
export function emailRates(s: EmailStats | null | undefined): { delivered: number; openPct: number | null; clickPct: number | null } {
  if (!s) return { delivered: 0, openPct: null, clickPct: null }
  const delivered = Math.max(0, (s.sent || 0) - (s.bounced || 0))
  const pct = (n: number) => (delivered > 0 ? Math.round((Math.min(n, delivered) / delivered) * 1000) / 10 : null)
  return { delivered, openPct: pct(s.opened || 0), clickPct: pct(s.clicked || 0) }
}

/** What the campaign screen may do in its state (mirrors the API's checks). */
/** The word list for why an email campaign stopped or waits (`last_error` of the server). */
export function emailTrouble(code: string): 'segment_missing' | 'no_recipients' | 'nothing_sent' | 'not_configured' | 'plan_feature' | 'account_suspended' | 'start_failed' | 'auth' | 'domain' | 'limit' | 'unreachable' | 'other' {
  switch (code) {
    case 'segment_missing': case 'no_recipients': case 'nothing_sent': case 'not_configured': case 'plan_feature': case 'account_suspended': case 'start_failed': return code
    case 'provider_auth': case 'smtp_auth': return 'auth'
    case 'domain_not_verified': return 'domain'
    case 'provider_rate_limit': case 'provider_quota': return 'limit'
    case 'provider_unreachable': case 'provider_unavailable': return 'unreachable'
    default: return 'other'
  }
}

export function emailActions(status: string): { send: boolean; schedule: boolean; cancel: boolean; test: boolean } {
  const editable = status === 'draft' || status === 'scheduled'
  return { send: editable, schedule: editable, cancel: ['scheduled', 'sending', 'paused_limit'].includes(status), test: true }
}

/**
 * "YYYY-MM-DD" + "HH:mm" in the phone's time zone → ISO string, or null when
 * the text is not a real date/time or is not in the future (the API refuses those).
 */
export function scheduleIso(date: string, time: string, now = Date.now()): string | null {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(latinDigits(date).trim())
  const t = /^(\d{1,2}):(\d{2})$/.exec(latinDigits(time).trim())
  if (!d || !t) return null
  const [y, mo, da, h, mi] = [+d[1], +d[2], +d[3], +t[1], +t[2]]
  if (mo < 1 || mo > 12 || da < 1 || da > 31 || h > 23 || mi > 59) return null
  const at = new Date(y, mo - 1, da, h, mi, 0, 0)
  if (at.getFullYear() !== y || at.getMonth() !== mo - 1 || at.getDate() !== da) return null
  if (at.getTime() <= now || at.getTime() > now + 365 * 86400000) return null
  return at.toISOString()
}

// ── Google reviews (lib/google-reviews) ─────────────────────────────────────

export const REVIEW_FILTERS = ['all', 'unanswered', 'negative'] as const
export type ReviewFilter = (typeof REVIEW_FILTERS)[number]
export const REPLY_MAX = 4096

/** "★★★☆☆" for 1–5 (0 / null → five empty stars). */
export const stars = (n: number | null | undefined) => {
  const k = Math.max(0, Math.min(5, Math.round(Number(n) || 0)))
  return '★'.repeat(k) + '☆'.repeat(5 - k)
}

/** Fills a saved reply: {name} = reviewer's first name, {business} = the location. */
export function fillReplyTemplate(body: string, reviewer: string | null | undefined, business: string | null | undefined): string {
  const first = String(reviewer || '').trim().split(/\s+/)[0] || ''
  return body.replace(/\{name\}/g, first).replace(/\{business\}/g, String(business || '')).replace(/\s+([,.!?])/g, '$1').trim()
}

// ── Tracked WhatsApp links (lib/crm-qw) ─────────────────────────────────────

export const WA_LINK_CHANNELS = ['ad', 'post', 'branch', 'salesperson', 'print', 'other'] as const
export type WaLinkChannel = (typeof WA_LINK_CHANNELS)[number]

/** The public short link the web app shows for a tracked link. */
export const waLinkUrl = (base: string, code: string) => `${base.replace(/\/+$/, '')}/w/${code}`

/** Leads → conversions as a percentage (null without leads). */
export const conversionPct = (leads: number, conversions: number) => (leads > 0 ? Math.round((conversions / leads) * 1000) / 10 : null)

// ── Customer portal (lib/portal/core.ts) ────────────────────────────────────

export const PORTAL_SECTIONS = ['orders', 'invoices', 'quotes', 'tickets', 'appointments', 'warranties', 'files', 'loyalty', 'profile'] as const
export type PortalSection = (typeof PORTAL_SECTIONS)[number]

/** Sections switched on in settings (a missing key means on, like the server). */
export function sectionMap(raw: unknown): Record<PortalSection, boolean> {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const out = {} as Record<PortalSection, boolean>
  for (const s of PORTAL_SECTIONS) out[s] = src[s] === undefined ? true : src[s] === true
  return out
}

// ── Academy (lib/platform-growth/academy) ───────────────────────────────────

export type LangText = Partial<Record<'en' | 'ar' | 'fr' | 'tr', string>>

/** Text in the app language, else English, else any language that has it. */
export function pickLang(v: LangText | string | null | undefined, lang: string): string {
  if (!v) return ''
  if (typeof v === 'string') return v
  const rec = v as Record<string, string | undefined>
  return rec[lang] || rec.en || Object.values(rec).find(Boolean) || ''
}

/** Lesson body (the academy's small rich-text format) as plain paragraphs for the phone. */
export function plainLesson(body: string): string[] {
  return String(body || '')
    .replace(/\r/g, '')
    .split(/\n{2,}/)
    .map(p => p
      .replace(/^#{1,6}\s*/gm, '')
      .replace(/\*\*(.+?)\*\*/g, '$1')
      .replace(/\[([^\]]+)\]\((https:[^)\s]+)\)/g, '$1 ($2)')
      .replace(/^\s*[-*•]\s+/gm, '• ')
      .trim())
    .filter(Boolean)
}

/** Quiz answers ready to submit: every question needs at least one option. */
export function quizComplete(questions: { id: string }[], answers: Record<string, string[]>): boolean {
  return questions.length > 0 && questions.every(q => (answers[q.id] || []).length > 0)
}

/** Toggle an option: single-choice questions keep one answer, multiple-choice a set. */
export function toggleAnswer(current: string[] | undefined, option: string, multiple: boolean): string[] {
  const cur = current || []
  if (!multiple) return [option]
  return cur.includes(option) ? cur.filter(x => x !== option) : [...cur, option]
}

// ── Affiliate (lib/platform-growth/affiliates) ──────────────────────────────

export interface AffBalance { currency: string; earned?: number; pending: number; available: number; paid: number }

/** The payout the button asks for: the whole available balance of the largest currency, when at least the minimum. */
export function payoutCandidate(balances: AffBalance[], minPayout: number, hasOpenRequest: boolean): { currency: string; amount: number } | null {
  if (hasOpenRequest) return null
  const best = [...balances].sort((a, b) => b.available - a.available)[0]
  if (!best || best.available <= 0 || best.available < minPayout) return null
  return { currency: best.currency, amount: round2(best.available) }
}

// ── Migration service (lib/migration/service.ts) ────────────────────────────

export const SOURCE_CRMS = ['hubspot', 'zoho_crm', 'pipedrive', 'salesforce', 'bitrix24', 'kommo', 'zoho_bigin', 'google_contacts', 'whatsapp_business', 'excel', 'other'] as const
export const DATA_SIZES = ['lt_1k', '1k_10k', '10k_50k', '50k_plus'] as const
export type DataSize = (typeof DATA_SIZES)[number]
export const RECORD_TYPES = ['contacts', 'companies', 'deals', 'notes', 'tasks', 'products', 'chats'] as const
export const SLOTS = ['morning', 'afternoon', 'evening', 'any'] as const
export const MIGRATION_STEPS = ['requested', 'scheduled', 'in_progress', 'review', 'done'] as const
export const CHECKLIST_KEYS = ['kickoff_call', 'source_access', 'export_received', 'field_mapping', 'dry_run', 'import', 'verify_counts', 'customer_signoff'] as const

export type Billing = 'free_annual' | 'free_admin' | 'paid' | 'quote'

/** The price the server will set for a data size (quoteFor): over 50k is quoted by the team. */
export function migrationPrice(
  prices: Partial<Record<DataSize, number>> | null | undefined, size: DataSize | null, annual: boolean, freeForAnnual: boolean, currency: string,
): { billing: Billing; price: number; currency: string } {
  const list = !size || size === '50k_plus' ? null : Number(prices?.[size])
  if (list === null || !Number.isFinite(list)) return { billing: 'quote', price: 0, currency }
  if (annual && freeForAnnual) return { billing: 'free_annual', price: 0, currency }
  if (list <= 0) return { billing: 'free_admin', price: 0, currency }
  return { billing: 'paid', price: list, currency }
}

/** The customer may cancel before the work starts. */
export const migrationCanCancel = (status: string) => status === 'requested' || status === 'scheduled'

/** Index of the status on the progress bar (-1 for cancelled). */
export const migrationStep = (status: string) => (MIGRATION_STEPS as readonly string[]).indexOf(status)

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

/** Field keys the API would reject (validateRequest), checked before sending. */
export function migrationFormErrors(f: {
  source_crm: string; source_other: string; data_size: string; record_types: string[]; contact_name: string; contact_email: string; contact_phone: string; preferred_date: string
}, today = new Date().toISOString().slice(0, 10)): string[] {
  const out: string[] = []
  if (!(SOURCE_CRMS as readonly string[]).includes(f.source_crm)) out.push('source_crm')
  if (f.source_crm === 'other' && !f.source_other.trim()) out.push('source_other')
  if (!(DATA_SIZES as readonly string[]).includes(f.data_size)) out.push('data_size')
  if (!f.record_types.some(x => (RECORD_TYPES as readonly string[]).includes(x))) out.push('record_types')
  if (!f.contact_name.trim()) out.push('contact_name')
  if (!EMAIL_RE.test(f.contact_email.trim().toLowerCase())) out.push('contact_email')
  const phone = latinDigits(f.contact_phone).trim().replace(/[^\d+]/g, '')
  if (f.contact_phone.trim() && !/^\+?\d{8,15}$/.test(phone)) out.push('contact_phone')
  const d = latinDigits(f.preferred_date).trim()
  if (d && (!/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(Date.parse(d)) || d < today)) out.push('preferred_date')
  return out
}

// ── "WABEK saved you" (lib/platform-growth/savings) ─────────────────────────

export interface Money { currency: string; amount: number }
export type SavingsValue =
  | { key: 'auto_replies'; replies: number; hours: number }
  | { key: 'cod'; avoided: number; money_saved: number; currency: string }
  | { key: 'carts'; recovered: number; revenue: Money[] }
  | { key: 'receipts'; matched: number; amount: Money[] }
  | { key: 'no_shows'; kept: number; value: Money[] }

/** Visible metrics that have something to show, in the server's order. */
export function savingsShown(metrics: SavingsValue[] | null | undefined, hidden: string[] | null | undefined): SavingsValue[] {
  const hide = new Set(hidden || [])
  return (metrics || []).filter(m => {
    if (hide.has(m.key)) return false
    switch (m.key) {
      case 'auto_replies': return m.replies > 0
      case 'cod': return m.avoided > 0
      case 'carts': return m.recovered > 0
      case 'receipts': return m.matched > 0
      case 'no_shows': return m.kept > 0
      default: return false
    }
  })
}

/** The biggest money amount of a list (the widget shows one currency per line). */
export const topMoney = (list: Money[] | null | undefined): Money | null => [...(list || [])].sort((a, b) => b.amount - a.amount)[0] || null

// ── CSV (lead form submissions, shared as text) ─────────────────────────────

const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v)
  // Formula injection guard for spreadsheet apps.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

/** CSV of form submissions: date, then every field key seen, in first-seen order. */
export function submissionsCsv(rows: { created_at: string; data: Record<string, unknown> }[]): string {
  const keys: string[] = []
  for (const r of rows) for (const k of Object.keys(r.data || {})) if (!keys.includes(k)) keys.push(k)
  const lines = [['created_at', ...keys].map(csvCell).join(',')]
  for (const r of rows) lines.push([r.created_at, ...keys.map(k => (r.data || {})[k])].map(csvCell).join(','))
  return lines.join('\n')
}
