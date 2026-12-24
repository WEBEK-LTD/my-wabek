// A refunded or disputed platform payment takes back the reseller's earning on
// it (migration 496). Repeating an event changes nothing.
import type Stripe from 'stripe'
import type { SupabaseClient } from '@supabase/supabase-js'
import { isMissingDbObject, warnMissingOnce } from './db-compat'
import { insertCodedNotification } from './notification-codes'

type DisputeFacts = Pick<Stripe.Dispute, 'amount' | 'status'>

const share = (part: number | null | undefined, whole: number) => (whole > 0 ? Math.min(1, Math.max(0, Number(part || 0) / whole)) : 0)

/** Part of the payment a dispute holds back: nothing for an inquiry or a dispute that was won. */
export function disputeShare(d: DisputeFacts, chargeAmount: number): number {
  return d.status === 'won' || d.status.startsWith('warning') ? 0 : share(d.amount, chargeAmount)
}

export async function reverseResellerEarning(db: SupabaseClient, charge: Stripe.Charge, dispute?: DisputeFacts | null): Promise<void> {
  const invoice = typeof charge.invoice === 'string' ? charge.invoice : charge.invoice?.id
  if (!invoice) return
  const { data, error } = await db.rpc('reseller_reverse_earning', {
    p_invoice: invoice,
    p_refund: share(charge.amount_refunded, charge.amount),
    p_dispute: dispute ? disputeShare(dispute, charge.amount) : null,
  })
  if (error) {
    if (isMissingDbObject(error)) return warnMissingOnce('reseller_reverse_earning() (496)', error)
    throw new Error(`reseller reversal failed: ${error.message}`) // Stripe sends the event again
  }
  for (const r of (data || []) as { reseller_id: string; delta: number }[]) {
    const amount = `$${Math.abs(Number(r.delta)).toFixed(2)}`
    const back = Number(r.delta) > 0
    await insertCodedNotification({
      userId: r.reseller_id, type: back ? 'info' : 'warning', link: '/dashboard/reseller?tab=payouts',
      code: back ? 'reseller_earning_restored' : 'reseller_earning_reversed', params: { amount },
      title: back ? 'Earning given back' : 'Earning taken back',
      body: back ? `A client’s payment dispute was won. ${amount} is back in your balance.`
        : `A client’s payment was refunded or disputed. ${amount} was taken off your balance.`,
    })
  }
}
