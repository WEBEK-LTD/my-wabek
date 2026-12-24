// Accepted quote → deals (lib/crm/deals.ts) and orders (lib/commerce).
// quotes.deal_id / quotes.order_id keep the ids of what was changed / created.
import { supabaseAdmin } from '@/lib/supabase'
import { updateDeal } from '@/lib/crm/deals'
import { createOrder } from '@/lib/commerce'
import { currencyDecimals, toNumber, wholeLine } from '@/lib/commerce/money'
import { findExternalOrder } from '@/lib/commerce/orders'

export type AdapterResult = { ok: true; id?: string; code?: string } | { ok: false; reason: 'unavailable' | 'failed'; error?: string; code?: string }

export interface DealWonInput { userId: string; dealId: string; amount: number; currency: string; quoteId: string }
export interface OrderFromQuoteInput {
  userId: string; quoteId: string; number: string; contactId: string | null; customer: { name: string; phone: string; email: string }
  currency: string; language?: string | null
  /** `net` = the line's amount after its own discount, before the quote discount and tax. */
  items: Array<{ name: string; qty: number; unit_price: number; net?: number; tax_pct?: number }>
  /** The amounts the customer accepted: the order gets exactly these. */
  discount_total: number
  tax_total: number
}

/** Mark the linked deal won, with the quote total as its value. A deal in another currency keeps its own ('deal_currency'). */
export async function markDealWon(p: DealWonInput): Promise<AdapterResult> {
  try {
    const { data } = await supabaseAdmin().from('crm_deals').select('currency').eq('id', p.dealId).eq('user_id', p.userId).maybeSingle()
    const other = !!data?.currency && data.currency !== p.currency
    const deal = await updateDeal(p.userId, null, p.dealId, other ? { status: 'won' } : { status: 'won', value: p.amount })
    return { ok: true, id: deal.id, ...(other ? { code: 'deal_currency' } : {}) }
  } catch (e) {
    return { ok: false, reason: 'failed', error: (e as Error)?.message }
  }
}

/**
 * Create a commerce order with the quote's lines, its discount and its tax on
 * top of the prices, whatever the store's own VAT setting says: the order asks
 * for the total the customer accepted. One order per quote, also when it is
 * asked for twice.
 */
export async function createOrderFromQuote(p: OrderFromQuoteInput): Promise<AdapterResult> {
  try {
    const existing = await findExternalOrder(p.userId, 'quote', p.quoteId)
    if (existing) return { ok: true, id: existing.id }
    const items = p.items.filter(i => i.qty > 0).map(i => ({ ...wholeLine(i.name, i.qty, i.net ?? i.qty * i.unit_price, p.currency), vat_rate: i.tax_pct ?? 0 }))
    const r = await createOrder({
      userId: p.userId, contactId: p.contactId, customerName: p.customer.name || null, customerPhone: p.customer.phone,
      language: p.language || null, currency: p.currency, items, pricesIncludeVat: false, discountTotal: p.discount_total, vatTotal: p.tax_total,
      source: 'quote', externalSource: 'quote', externalId: p.quoteId, notes: `Quote ${p.number}`,
    })
    return { ok: true, id: r.order.id }
  } catch (e) {
    const code = (e as { code?: unknown })?.code
    return { ok: false, reason: 'failed', error: (e as Error)?.message, code: typeof code === 'string' ? code : undefined }
  }
}

export interface QuoteOrder { id: string; number: number; currency: string; total: number; differs: boolean }

/** The order made from an accepted quote. `differs`: without a delivery fee added later it does not ask for the accepted total. */
export async function orderOfQuote(userId: string, orderId: string, accepted: number): Promise<QuoteOrder | null> {
  const { data: o, error } = await supabaseAdmin().from('commerce_orders').select('id, number, status, currency, total, delivery_fee, prices_include_vat, vat_rate').eq('id', orderId).eq('user_id', userId).maybeSingle()
  if (error) throw error
  if (!o) return null
  const goods = toNumber(o.total) - toNumber(o.delivery_fee) * (o.prices_include_vat ? 1 : 1 + toNumber(o.vat_rate) / 100)
  const tolerance = 2.5 * 10 ** -currencyDecimals(o.currency) // rounding of the tax on a delivery fee
  return {
    id: o.id, number: Number(o.number), currency: o.currency, total: toNumber(o.total),
    differs: !['cancelled', 'returned'].includes(o.status) && Math.abs(goods - accepted) > tolerance,
  }
}
