// A store order → the lines of its invoice. The invoice must ask for exactly
// what the customer paid, whatever the store calls a price: Salla gives prices
// without VAT, Shopify says which of the two it sends, discounts and delivery
// are outside the items. Pure.
import type { InvoiceLine, NormalizedOrder } from './types'

const cents = (n: number) => Math.round(n * 100)

/** The VAT rate of the order when the store tells the tax; undefined = not known, or several rates in one order. */
export function orderTaxRate(o: Pick<NormalizedOrder, 'total' | 'taxTotal'>): number | undefined {
  if (o.taxTotal === undefined) return undefined
  if (!o.taxTotal) return 0
  const net = o.total.amount - o.taxTotal
  if (net <= 0) return undefined
  const rate = (o.taxTotal / net) * 100
  const known = Math.round(rate * 2) / 2
  // Amounts are rounded to 0.01, so the rate of a small order is not exact.
  return Math.abs(rate - known) <= Math.max(0.05, 2 / net) ? known : undefined
}

/** A price for one of `quantity` pieces that multiplies back to the line's amount. */
const each = (lineCents: number, quantity: number) => {
  const unit = lineCents / 100 / quantity
  return cents(unit) * quantity === lineCents ? cents(unit) / 100 : Math.round(unit * 1e4) / 1e4
}

/**
 * Lines with the tax included that add up to the order's total: the items with
 * their share of the discount (e-invoices allow no negative lines), delivery,
 * and what else the store charged (a fee for cash on delivery, a tip …).
 */
export function orderInvoiceLines(o: NormalizedOrder, words: { shipping: string; other: string; item: string }): InvoiceLine[] {
  const total = cents(o.total.amount)
  const gross = o.taxIncluded === false && o.taxTotal && o.total.amount > o.taxTotal ? o.total.amount / (o.total.amount - o.taxTotal) : 1
  const items = (o.items || []).filter(i => i.quantity > 0).map(i => ({
    description: i.name || words.item, sku: i.sku, quantity: i.quantity,
    amount: cents((i.unitPrice ?? (i.total ?? 0) / i.quantity) * i.quantity * gross),
  }))
  const worth = items.reduce((n, i) => n + i.amount, 0)
  if (!worth || total <= 0) return [{ description: `${words.item} ${o.number}`.trim(), quantity: 1, unitPrice: total / 100 }]

  const shipping = Math.min(total, cents((o.shippingTotal || 0) * gross))
  // Rounding of a converted price is not a fee of its own.
  const slack = items.length + 1
  const rest = total - shipping
  const other = rest - worth > slack ? rest - worth : 0
  const goods = rest - other
  let left = goods
  const lines = items.map((i, n) => {
    const amount = n === items.length - 1 ? left : Math.round((i.amount * goods) / worth)
    left -= amount
    return { description: i.description, sku: i.sku, quantity: i.quantity, unitPrice: each(amount, i.quantity) }
  })
  if (shipping) lines.push({ description: words.shipping, sku: undefined, quantity: 1, unitPrice: shipping / 100 })
  if (other) lines.push({ description: words.other, sku: undefined, quantity: 1, unitPrice: other / 100 })
  return lines
}

/** A price with the tax in it → without. Long enough for the program to come back to the same total. */
export const withoutTax = (price: number, rate: number) => Math.round((price / (1 + rate / 100)) * 1e6) / 1e6

/** Whether the accounting program's invoice asks for another amount than the order (0.05 = its own rounding). */
export const totalDiffers = (invoice: number | undefined, order: number) => invoice !== undefined && Math.abs(invoice - order) > 0.05
