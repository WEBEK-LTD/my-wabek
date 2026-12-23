// Payment receipts (lib/crm-qw/receipts.ts) for orders of the shop: the open
// orders a receipt may pay, the receipt as a payment of one of them, and that
// payment taken back when the receipt belonged to another order.
import { supabaseAdmin } from '@/lib/supabase'
import { FULL_ACCESS, applyAccess, type RecordAccess } from '@/lib/governance/scope'
import { getCommerceAccess } from './access'
import { getOrder, recordPayment, reversePayment, type OrderRow } from './orders'

const COLS = 'id, number, total, amount_paid, currency, payment_reference, customer_phone, customer_name, contact_id, language, status, payment_status, external_source, external_id, created_at'

/** What is still to be paid. */
const dueOf = (o: { total?: unknown; amount_paid?: unknown }) => Math.max(0, Math.round((Number(o.total || 0) - Number(o.amount_paid || 0)) * 1000) / 1000)

/** An order of the shop in the shape of a cash-on-delivery order; `total` is what is left to pay (of a paid order: what it cost). */
export interface PayableOrder {
  kind: 'commerce'; id: string; order_number: string; external_id: string | null; total: number; currency: string; contact_id: string | null
  customer_name: string | null; phone: string | null; language: string | null; payment_status: string; status: string; created_at: string; store: string | null
}

export const payable = (o: Record<string, unknown>): PayableOrder => ({
  kind: 'commerce', id: String(o.id), order_number: String(o.number), external_id: (o.payment_reference as string) || null, total: dueOf(o) || Number(o.total) || 0, currency: String(o.currency || ''),
  contact_id: (o.contact_id as string) || null, customer_name: (o.customer_name as string) || null, phone: (o.customer_phone as string) || null, language: (o.language as string) || null,
  payment_status: String(o.payment_status), status: String(o.status), created_at: String(o.created_at), store: o.external_source && o.external_id ? `${o.external_source}:${o.external_id}` : null,
})

/** Orders of the shop with something left to pay, newest first. Empty when the account has no shop. */
export async function openCommerceOrders(ownerId: string, p: { since: string; contactId?: string | null; limit?: number; access?: RecordAccess }): Promise<PayableOrder[]> {
  if (!(await getCommerceAccess(ownerId)).commerce) return []
  let q = supabaseAdmin().from('commerce_orders').select(COLS).eq('user_id', ownerId).in('payment_status', ['unpaid', 'pending', 'partially_paid'])
    .not('status', 'in', '(cancelled,returned)').gte('created_at', p.since)
  if (p.contactId) q = q.eq('contact_id', p.contactId)
  const { data, error } = await applyAccess(q, p.access || FULL_ACCESS, 'order').order('created_at', { ascending: false }).limit(p.limit || 200)
  if (error) throw error
  return (data || []).filter(o => dueOf(o) > 0).map(o => payable(o as Record<string, unknown>))
}

export async function commerceOrdersById(ownerId: string, ids: string[], access: RecordAccess = FULL_ACCESS): Promise<PayableOrder[]> {
  if (!ids.length) return []
  const { data, error } = await applyAccess(supabaseAdmin().from('commerce_orders').select(COLS).eq('user_id', ownerId).in('id', ids), access, 'order')
  if (error) throw error
  return (data || []).map(o => payable(o as Record<string, unknown>))
}

const methodOf = (provider: unknown): 'instapay' | 'vodafone_cash' | 'bank' =>
  /insta\s*pay|انستا|إنستا/i.test(String(provider)) ? 'instapay' : /vodafone|فودافون/i.test(String(provider)) ? 'vodafone_cash' : 'bank'
const refOf = (receiptId: string) => `receipt:${receiptId}`

/**
 * Records the receipt's money on the order (once per receipt). Without an
 * amount in the order's currency the rest of the order is meant: a person looked
 * at the picture and said it pays this order. Null when nothing is left to pay.
 */
export async function applyCommerceReceipt(ownerId: string, orderId: string, p: { receiptId: string; amount: number | null; currency: string | null; provider?: string | null; actorId?: string | null; notify?: boolean }): Promise<OrderRow | null> {
  const found = await getOrder(supabaseAdmin(), ownerId, orderId)
  const due = found ? dueOf(found.order) : 0
  if (!found || !(due > 0) || ['cancelled', 'returned'].includes(found.order.status) || ['paid', 'refunded'].includes(found.order.payment_status)) return null
  const same = !p.currency || p.currency.toUpperCase() === found.order.currency
  const { order } = await recordPayment(ownerId, {
    orderId, amount: same && p.amount ? p.amount : due, provider: 'manual', method: methodOf(p.provider), actorId: p.actorId || null, notify: p.notify,
    providerRef: refOf(p.receiptId), raw: { source: 'receipt', receipt_id: p.receiptId },
  })
  return order
}

/** The receipt belonged to another order: its payment leaves this one. */
export const undoCommerceReceipt = (ownerId: string, receiptId: string, actorId?: string | null) =>
  reversePayment(ownerId, { provider: 'manual', providerRef: refOf(receiptId), actorId })
