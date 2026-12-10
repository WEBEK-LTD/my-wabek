// Hook for receipt reading (lib/crm-qw/receipts.ts): match an extracted
// InstaPay / Vodafone Cash / bank receipt against commerce orders, and record
// it as a payment when the reader (or a reviewer) accepts the match.
//
//   const m = await matchCommerceReceipt(ownerId, { amount, currency, reference, phone, text })
//   if (m.best && m.confident) await applyCommerceReceipt(ownerId, m.best.orderId, { amount, method: 'instapay', receiptId })
import { getCommerceAccess } from './access'
import { findOrdersForPaymentMatch, recordPayment } from './orders'

export interface ReceiptFacts { amount?: number | null; currency?: string | null; reference?: string | null; phone?: string | null; text?: string | null }

/**
 * Best commerce orders for a receipt. `confident` = a payment reference matched,
 * or the amount still due + the customer's phone matched and no other order
 * scores as high. Empty when the account has no commerce.
 */
export async function matchCommerceReceipt(ownerId: string, r: ReceiptFacts) {
  if (!(await getCommerceAccess(ownerId)).commerce) return { best: null, candidates: [], confident: false }
  const ranked = await findOrdersForPaymentMatch(ownerId, { ...r, limit: 5 }).catch(() => [])
  const candidates = ranked.map(m => ({ orderId: m.order.id, number: Number((m.order as Record<string, unknown>).number), score: m.score, reasons: m.reasons, total: m.order.total, amountPaid: m.order.amount_paid, currency: m.order.currency }))
  const top = candidates[0] || null
  const second = candidates[1]
  const confident = !!top && (top.reasons.includes('reference') || (top.reasons.includes('amount_due') && top.reasons.includes('phone'))) && (!second || second.score < top.score)
  return { best: top, candidates, confident }
}

/** Records the receipt's amount on the order (idempotent per receipt id). */
export function applyCommerceReceipt(ownerId: string, orderId: string, p: { amount: number; method?: 'instapay' | 'vodafone_cash' | 'bank' | null; receiptId?: string | null; actorId?: string | null }) {
  return recordPayment(ownerId, {
    orderId, amount: p.amount, provider: 'manual', method: p.method || 'instapay', actorId: p.actorId || null,
    providerRef: p.receiptId ? `receipt:${p.receiptId}` : null, raw: { source: 'receipt', receipt_id: p.receiptId || null },
  })
}
