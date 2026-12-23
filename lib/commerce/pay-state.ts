// What became of an order payment, for the page customers land on after paying
// (pages/pay/result.tsx). Keyed by our payment id, which only the pay link knows.
// Says nothing about the order or the customer. Server-side only.
import { supabaseAdmin } from '@/lib/supabase'
import { UUID } from './api'
import { pickInstance } from './messaging'

export type PayState = 'paid' | 'pending' | 'failed'

export async function payState(paymentId: string): Promise<{ state: PayState; whatsapp: string | null } | null> {
  if (!UUID.test(paymentId)) return null
  const db = supabaseAdmin()
  const { data: pay, error } = await db.from('commerce_payments').select('status, order_id, user_id').eq('id', paymentId).maybeSingle()
  if (error) throw error
  if (!pay) return null
  const { data: order } = await db.from('commerce_orders').select('instance_id').eq('id', pay.order_id).maybeSingle()
  // The number the link was sent from: that is the chat to go back to.
  const from = await pickInstance(pay.user_id, order?.instance_id as string | null).catch(() => null)
  const digits = String((from as { phone_number?: string | null } | null)?.phone_number || '').replace(/\D/g, '')
  return {
    // A link that was called off or ran out may still have been paid a moment before: only the provider knows.
    state: pay.status === 'paid' || pay.status === 'refunded' ? 'paid' : pay.status === 'failed' ? 'failed' : 'pending',
    whatsapp: digits.length >= 7 ? digits : null,
  }
}
