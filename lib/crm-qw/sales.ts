// What leads bought, wherever WABEK recorded it: cash-on-delivery and store
// orders (crm_orders), Commerce orders and won deals. One rule for Ads & ROI
// and for the buyers of a tracked link.
import { selectAll } from '@/lib/reports/server'
import type { AdsSettings, DB } from './server'

/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>

export interface Sale { contactId: string; amount: number; currency: string }

const code = (currency: unknown) => String(currency || '').trim().toUpperCase()

/**
 * Sales of leads (contact → time of the first message from the source) after
 * that message and before `before`. A sale recorded in two places counts once:
 * a store order that is a Commerce order too (same outside id), and a won deal
 * with its order — the one made from the deal's quote, or one of the same
 * customer with the same amount. A won deal has no payment state: it counts
 * also when only paid orders do.
 */
export async function salesOf(db: DB, userId: string, since: Map<string, string>, opts: { conversion: AdsSettings['conversion']; before?: string }): Promise<Sale[]> {
  const paidOnly = opts.conversion === 'paid'
  const until = opts.before ? Date.parse(opts.before) : Infinity
  const inTime = (contactId: string, at: string) => Date.parse(at) >= Date.parse(since.get(contactId)!) && Date.parse(at) < until
  const quotes = since.size ? await selectAll(db.from('quotes').select('id, deal_id, order_id').eq('user_id', userId).not('deal_id', 'is', null).not('order_id', 'is', null).order('id')) : []

  const salesOfContacts = async (ids: string[]): Promise<Sale[]> => {
    const rows = (table: string, columns: string) => db.from(table).select(columns).eq('user_id', userId).in('contact_id', ids)
    const [orders, shopOrders, deals]: Row[][] = await Promise.all([
      selectAll(rows('crm_orders', 'id, contact_id, external_id, total, currency, status, status_reason, payment_status, created_at').order('id')),
      selectAll(rows('commerce_orders', 'id, contact_id, external_id, total, currency, status, payment_status, created_at').order('id')),
      selectAll(rows('crm_deals', 'id, contact_id, value, currency, closed_at').eq('status', 'won').eq('is_sample', false).order('id')),
    ])
    const inCommerce = new Set(shopOrders.filter(o => o.external_id).map(o => `${o.contact_id}:${o.external_id}`))
    const sold = [
      ...shopOrders.filter(o => !['cancelled', 'returned'].includes(o.status)
        && (o.payment_status === 'paid' || (!paidOnly && (o.payment_status === 'partially_paid' || (o.status !== 'new' && o.payment_status !== 'refunded'))))),
      ...orders.filter(o => o.status !== 'cancelled' && !inCommerce.has(`${o.contact_id}:${o.external_id}`)
        && (o.payment_status === 'paid' || (!paidOnly && o.payment_status !== 'refunded' && (['confirmed', 'rescheduled'].includes(o.status) || o.status_reason === 'store_shipped')))),
    ].filter(o => inTime(o.contact_id, o.created_at)).map(o => ({ id: o.id as string, contactId: o.contact_id as string, amount: Number(o.total) || 0, currency: code(o.currency) }))

    const withoutDeal = [...sold]
    for (const d of deals) {
      if (!d.closed_at || !inTime(d.contact_id, d.closed_at)) continue
      const deal = { id: d.id as string, contactId: d.contact_id as string, amount: Number(d.value) || 0, currency: code(d.currency) }
      const quoted = withoutDeal.findIndex(o => quotes.some(q => q.deal_id === deal.id && q.order_id === o.id))
      const order = quoted >= 0 ? quoted : withoutDeal.findIndex(o => o.contactId === deal.contactId && o.amount === deal.amount && (!o.currency || o.currency === deal.currency))
      if (order >= 0) withoutDeal.splice(order, 1)
      else sold.push(deal)
    }
    return sold.map(({ contactId, amount, currency }) => ({ contactId, amount, currency }))
  }

  const contacts = Array.from(since.keys()), sales: Sale[] = []
  for (let i = 0; i < contacts.length; i += 1000) {
    const parts = await Promise.all([0, 200, 400, 600, 800].map(n => contacts.slice(i + n, i + n + 200)).filter(ids => ids.length).map(salesOfContacts))
    for (const part of parts) for (const sale of part) sales.push(sale)
  }
  return sales
}
