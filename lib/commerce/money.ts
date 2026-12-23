// Money maths for orders: rounding per currency, VAT (inclusive / exclusive),
// discounts, delivery fees, exchange rates, installments. Pure functions.
import { symbolOrder } from '../symbol-order'
import { CURRENCIES } from './constants'

export const currencyDecimals = (currency: string): number => CURRENCIES[String(currency || '').toUpperCase()] ?? 2

/** Round half away from zero to the currency's minor unit (avoids 1.005 → 1.00). */
export function roundMoney(amount: number, currency = 'USD'): number {
  const d = currencyDecimals(currency)
  const f = 10 ** d
  const n = Number(amount) || 0
  return Math.sign(n) * Math.round((Math.abs(n) + Number.EPSILON) * f) / f
}

export const toNumber = (v: unknown, def = 0): number => {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? ''))
  return Number.isFinite(n) ? n : def
}

export interface LineInput { unitPrice: number; quantity: number; vatRate?: number | null }

export interface TotalsInput {
  lines: LineInput[]
  currency: string
  /** Order VAT rate in percent (used for lines without their own rate, and for the delivery fee). */
  vatRate: number
  /** true: prices already contain VAT (shown separately); false: VAT is added on top. */
  pricesIncludeVat: boolean
  discountPct?: number
  /** The discount as an amount of the goods (a fixed discount, a store's own, the one kept on the order). Wins over the percentage. */
  discountTotal?: number | null
  /** VAT the customer already agreed to (an accepted quote): used as it is. */
  vatTotal?: number | null
  deliveryFee?: number
}

export interface Totals {
  lines: { lineTotal: number }[]
  subtotal: number
  discountTotal: number
  vatTotal: number
  deliveryFee: number
  total: number
}

const clampPct = (p: unknown) => Math.min(100, Math.max(0, toNumber(p)))

/**
 * Order totals. The discount applies to the goods (not the delivery fee) and
 * is spread over the lines before VAT, so mixed VAT rates stay correct.
 *   inclusive: total = subtotal − discount + delivery; VAT is the part of that already inside.
 *   exclusive: total = subtotal − discount + delivery + VAT on (goods − discount + delivery).
 */
export function computeTotals(input: TotalsInput): Totals {
  const { currency } = input
  const orderRate = clampPct(input.vatRate)
  const delivery = Math.max(0, roundMoney(toNumber(input.deliveryFee), currency))

  const lines = input.lines.map(l => ({
    lineTotal: roundMoney(Math.max(0, toNumber(l.unitPrice)) * Math.max(0, Math.floor(toNumber(l.quantity))), currency),
    rate: l.vatRate === null || l.vatRate === undefined ? orderRate : clampPct(l.vatRate),
  }))
  const subtotal = roundMoney(lines.reduce((s, l) => s + l.lineTotal, 0), currency)
  const discountTotal = input.discountTotal === null || input.discountTotal === undefined
    ? roundMoney(subtotal * clampPct(input.discountPct) / 100, currency)
    : Math.min(subtotal, Math.max(0, roundMoney(toNumber(input.discountTotal), currency)))
  // From the rounded amount: recalculating an order from its stored discount gives the same VAT again.
  const keep = subtotal > 0 ? 1 - discountTotal / subtotal : 1

  let vat = 0
  for (const l of lines) {
    const net = l.lineTotal * keep
    vat += input.pricesIncludeVat ? net - net / (1 + l.rate / 100) : net * l.rate / 100
  }
  vat += input.pricesIncludeVat ? delivery - delivery / (1 + orderRate / 100) : delivery * orderRate / 100
  const vatTotal = roundMoney(input.vatTotal === null || input.vatTotal === undefined ? vat : Math.max(0, toNumber(input.vatTotal)), currency)

  const goods = subtotal - discountTotal
  const total = roundMoney(input.pricesIncludeVat ? goods + delivery : goods + delivery + vatTotal, currency)
  return { lines: lines.map(l => ({ lineTotal: l.lineTotal })), subtotal, discountTotal, vatTotal, deliveryFee: delivery, total }
}

/**
 * Order lines hold whole quantities. A line that cannot be written that way
 * without changing its total (2.5 hours, 3 pieces for 10.00) becomes one piece
 * at the full price with the quantity in its name.
 */
export function wholeLine(name: string, quantity: number, lineTotal: number, currency = 'USD'): { name: string; quantity: number; unit_price: number } {
  const total = roundMoney(lineTotal, currency)
  const unit = roundMoney(total / quantity, currency)
  if (Number.isInteger(quantity) && quantity >= 1 && quantity <= 100000 && roundMoney(unit * quantity, currency) === total) return { name, quantity, unit_price: unit }
  return { name: `${name.slice(0, 270)} (× ${quantity})`, quantity: 1, unit_price: total }
}

// ── Exchange rates ───────────────────────────────────────────────────────────
// Rates are stored as "units of X per 1 base currency" (base → 1).

/** Rate of `currency` against `base` from a rates map; 1 for the base itself, null when unknown. */
export function rateFor(currency: string, base: string, rates: Record<string, unknown> | null | undefined): number | null {
  const c = String(currency || '').toUpperCase()
  const b = String(base || '').toUpperCase()
  if (!c || c === b) return 1
  const r = toNumber(rates?.[c], NaN)
  return Number.isFinite(r) && r > 0 ? r : null
}

/** The same rates for another base currency. null = the rate of the new base is not known, so they cannot be converted. */
export function rebaseRates(rates: Record<string, number>, from: string, to: string): Record<string, number> | null {
  const r = rateFor(to, from, rates)
  if (!r) return null
  const out: Record<string, number> = {}
  for (const [c, v] of Object.entries({ ...rates, [from]: 1 })) if (c !== to) out[c] = Number((v / r).toPrecision(10))
  return out
}

/** Amount in `currency` → amount in the base currency, at `rate` (units of currency per 1 base). */
export function toBase(amount: number, rate: number, base = 'USD'): number {
  const r = toNumber(rate, 1) || 1
  return roundMoney(toNumber(amount) / r, base)
}

// ── Installments ─────────────────────────────────────────────────────────────
/** Splits `total` into `count` parts in minor units; the first parts carry the remainder. */
export function splitInstallments(total: number, count: number, currency = 'USD'): number[] {
  const n = Math.max(1, Math.min(60, Math.floor(count)))
  const f = 10 ** currencyDecimals(currency)
  const minor = Math.round(roundMoney(total, currency) * f)
  const base = Math.floor(minor / n)
  const rest = minor - base * n
  return Array.from({ length: n }, (_, i) => (base + (i < rest ? 1 : 0)) / f)
}

/**
 * What each unpaid installment (earliest first) still asks for when `left` is
 * due on the order: money that came in outside the plan covers the earliest ones.
 */
export function openInstallments(amounts: number[], left: number, currency = 'USD'): number[] {
  let covered = Math.max(0, roundMoney(amounts.reduce((s, a) => s + a, 0) - Math.max(0, left), currency))
  return amounts.map(a => {
    const taken = Math.min(a, covered)
    covered = roundMoney(covered - taken, currency)
    return roundMoney(a - taken, currency)
  })
}

// ── Price lists / discounts ──────────────────────────────────────────────────
/** Unit price for a customer: a fixed list price wins, then the list's percentage off. */
export function listPrice(basePrice: number, opts: { fixed?: number | null; discountPct?: number | null; currency?: string }): number {
  if (opts.fixed !== null && opts.fixed !== undefined && Number.isFinite(Number(opts.fixed))) return roundMoney(Number(opts.fixed), opts.currency)
  return roundMoney(toNumber(basePrice) * (1 - clampPct(opts.discountPct) / 100), opts.currency)
}

/** A discount above the account's threshold needs a manager's approval (threshold 0 = off). */
export function needsDiscountApproval(discountPct: number, thresholdPct: number): boolean {
  const t = toNumber(thresholdPct)
  return t > 0 && toNumber(discountPct) > t
}

/** Payment status from what was paid so far. */
export function paymentStatusFor(amountPaid: number, total: number, currency = 'USD'): 'unpaid' | 'partially_paid' | 'paid' {
  const paid = roundMoney(amountPaid, currency)
  const due = roundMoney(total, currency)
  if (paid <= 0) return 'unpaid'
  return paid + 10 ** -currencyDecimals(currency) / 2 >= due ? 'paid' : 'partially_paid'
}

/**
 * What a provider's payment settles of the amount that was asked. Cards are
 * charged in hundredths, so 10.124 dinars charged as 10.12 are paid in full;
 * what a bank adds on top (card installments) is not the store's money.
 */
export function settledAmount(asked: number, charged?: number | null): number {
  return !charged || charged <= 0 || charged > asked - 0.006 ? asked : charged
}

/** Display formatting (server messages and UI). Latin digits in Arabic, like the rest of the UI. */
export function formatMoney(amount: number, currency: string, lang = 'en'): string {
  const locale = lang === 'ar' ? 'ar-u-nu-latn' : lang === 'en' ? 'en-GB' : lang
  const d = currencyDecimals(currency)
  try {
    return symbolOrder(new Intl.NumberFormat(locale, { style: 'currency', currency, minimumFractionDigits: d, maximumFractionDigits: d }).format(toNumber(amount)))
  } catch {
    return `${toNumber(amount).toFixed(d)} ${currency}`
  }
}
