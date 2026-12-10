// Accepted quote → deals (lib/crm/deals.ts) and orders (lib/commerce).
// quotes.deal_id / quotes.order_id keep the ids of what was changed / created.
import { updateDeal } from '@/lib/crm/deals'
import { createOrder } from '@/lib/commerce'

export type AdapterResult = { ok: true; id?: string } | { ok: false; reason: 'unavailable' | 'failed'; error?: string }

export interface DealWonInput { userId: string; dealId: string; amount: number; currency: string; quoteId: string }
export interface OrderFromQuoteInput {
  userId: string; quoteId: string; number: string; contactId: string | null; customer: { name: string; phone: string; email: string }
  currency: string; language?: string | null
  items: Array<{ name: string; qty: number; unit_price: number; net?: number; tax_pct?: number }>
  /** Quote-level discount already applied to the lines' net amounts (spread over the lines). */
  discount_total?: number
  total: number
}

/** Mark the linked deal won, with the quote total as its value. */
export async function markDealWon(p: DealWonInput): Promise<AdapterResult> {
  try {
    const deal = await updateDeal(p.userId, null, p.dealId, { status: 'won', value: p.amount })
    return { ok: true, id: deal.id }
  } catch (e) {
    return { ok: false, reason: 'failed', error: (e as Error)?.message }
  }
}

/**
 * Create a commerce order with the quote's lines. Each line's unit price is
 * its net amount (after the line discount and its share of the quote
 * discount) divided by the quantity, so the order matches the quote before tax.
 */
export async function createOrderFromQuote(p: OrderFromQuoteInput): Promise<AdapterResult> {
  try {
    const subtotal = p.items.reduce((s, i) => s + (i.net ?? i.qty * i.unit_price), 0)
    const disc = Math.max(0, p.discount_total || 0)
    const items = p.items.filter(i => i.qty > 0).map(i => {
      const net = i.net ?? i.qty * i.unit_price
      const after = subtotal > 0 ? net - disc * (net / subtotal) : net
      return { name: i.name, quantity: i.qty, unit_price: Math.round((after / i.qty) * 100) / 100, vat_rate: i.tax_pct ?? null }
    })
    const r = await createOrder({
      userId: p.userId, contactId: p.contactId, customerName: p.customer.name || null, customerPhone: p.customer.phone,
      language: p.language || null, currency: p.currency, items, source: 'quote', externalSource: 'quote', externalId: p.quoteId,
      notes: `Quote ${p.number}`,
    })
    return { ok: true, id: r.order.id }
  } catch (e) {
    return { ok: false, reason: 'failed', error: (e as Error)?.message }
  }
}
