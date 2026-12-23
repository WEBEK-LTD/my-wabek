// Quote totals — pure, no imports (unit-tested with node, tests/growth).
//
// Each line: qty × unit price, minus its own discount %, then its tax %.
// The quote-level discount (percent or fixed) is spread over the lines in
// proportion to their net amount before tax, so tax is always charged on the
// discounted price. All money is rounded to 2 decimals at line level and the
// totals are sums of the rounded lines (what the customer sees adds up).

export interface QuoteItemInput {
  name?: unknown
  description?: unknown
  qty?: unknown
  unit_price?: unknown
  discount_pct?: unknown
  tax_pct?: unknown
}

export interface QuoteItem {
  name: string
  description: string
  qty: number
  unit_price: number
  discount_pct: number
  tax_pct: number
  /** qty × unit price − line discount (before the quote discount and tax). */
  net: number
}

export interface QuoteTotals {
  items: QuoteItem[]
  subtotal: number
  discount_total: number
  tax_total: number
  total: number
}

export type DiscountType = 'none' | 'percent' | 'fixed'

export const MAX_ITEMS = 100
const MAX_MONEY = 1e12

export const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100

function num(v: unknown, min: number, max: number, fallback = 0): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, n))
}

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

/** Clean line items from user input: empty names dropped, numbers clamped. */
export function sanitizeItems(raw: unknown): QuoteItem[] {
  if (!Array.isArray(raw)) return []
  const out: QuoteItem[] = []
  for (const r of raw.slice(0, MAX_ITEMS)) {
    if (!r || typeof r !== 'object') continue
    const i = r as QuoteItemInput
    const name = str(i.name, 200)
    if (!name) continue
    const qty = num(i.qty, 0, 1e6, 1)
    const unit_price = round2(num(i.unit_price, 0, MAX_MONEY))
    const discount_pct = num(i.discount_pct, 0, 100)
    const tax_pct = num(i.tax_pct, 0, 100)
    const gross = qty * unit_price
    out.push({ name, description: str(i.description, 1000), qty, unit_price, discount_pct, tax_pct, net: round2(gross - gross * discount_pct / 100) })
  }
  return out
}

export function computeQuoteTotals(rawItems: unknown, discountType: DiscountType = 'none', discountValue: unknown = 0): QuoteTotals {
  const items = sanitizeItems(rawItems)
  const subtotal = round2(items.reduce((s, i) => s + i.net, 0))
  let discount = 0
  if (discountType === 'percent') discount = subtotal * num(discountValue, 0, 100) / 100
  else if (discountType === 'fixed') discount = num(discountValue, 0, MAX_MONEY)
  discount = round2(Math.min(discount, subtotal))

  let tax = 0
  if (subtotal > 0) {
    for (const i of items) {
      const share = i.net / subtotal
      const taxable = i.net - discount * share
      tax += round2(taxable * i.tax_pct / 100)
    }
  }
  tax = round2(tax)
  return { items, subtotal, discount_total: discount, tax_total: tax, total: round2(subtotal - discount + tax) }
}

/** Next quote number from a prefix and a counter: Q-0001. */
export function formatQuoteNumber(prefix: string, n: number): string {
  const p = (prefix || '').replace(/[^\p{L}\p{N}\-_/#]/gu, '').slice(0, 12)
  return `${p}${String(Math.max(1, Math.floor(n))).padStart(4, '0')}`
}

/** Status of a sent quote once its validity date passed (date-only, YYYY-MM-DD, end of that day UTC). */
export function isExpired(validUntil: string | null | undefined, now = new Date()): boolean {
  if (!validUntil || !/^\d{4}-\d{2}-\d{2}/.test(validUntil)) return false
  const end = new Date(`${validUntil.slice(0, 10)}T23:59:59.999Z`)
  return end.getTime() < now.getTime()
}

/** The status people see: a sent or opened quote past its validity date is expired. */
export function liveStatus(q: { status: string; valid_until?: string | null }, now = new Date()): string {
  return (q.status === 'sent' || q.status === 'viewed') && isExpired(q.valid_until, now) ? 'expired' : q.status
}

export interface CurrencyFigures { currency: string; quotes: number; open_value: number; accepted_value: number }

/** Figures over all quotes. Money is kept per currency, the currency of most quotes first. */
export function quoteFigures(rows: Array<{ status: string; valid_until?: string | null; currency: string; total: unknown; view_count?: number | null }>, now = new Date()) {
  const by_status: Record<string, number> = {}
  const money = new Map<string, CurrencyFigures>()
  const add = (sum: number, total: unknown) => Math.round((sum + (Number(total) || 0)) * 1000) / 1000 // up to three decimals (KWD)
  let viewed = 0
  for (const r of rows) {
    const status = liveStatus(r, now)
    by_status[status] = (by_status[status] || 0) + 1
    if (status !== 'draft' && Number(r.view_count) > 0) viewed++
    const m = money.get(r.currency) || { currency: r.currency, quotes: 0, open_value: 0, accepted_value: 0 }
    money.set(r.currency, m)
    m.quotes++
    if (status === 'sent' || status === 'viewed') m.open_value = add(m.open_value, r.total)
    if (status === 'accepted') m.accepted_value = add(m.accepted_value, r.total)
  }
  return {
    total: rows.length, sent: rows.length - (by_status.draft || 0), viewed, by_status,
    by_currency: [...money.values()].sort((a, b) => b.quotes - a.quotes || a.currency.localeCompare(b.currency)),
  }
}

/** Money in the quote's language (Arabic keeps Latin digits, like the dashboard). */
export function formatMoney(n: number, currency: string, lang: string): string {
  const locale = lang === 'ar' ? 'ar-u-nu-latn' : lang === 'en' ? 'en-GB' : lang
  try { return new Intl.NumberFormat(locale, { style: 'currency', currency, maximumFractionDigits: 2 }).format(n) } catch { return `${n.toFixed(2)} ${currency}` }
}
