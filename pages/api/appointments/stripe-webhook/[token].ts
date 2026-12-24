import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { readRawBody } from '@/lib/raw-body'
import { decryptSettingSecret, stripeClient } from '@/lib/appointments/payments'
import { cancelRegistration, type RegistrationRow } from '@/lib/appointments/events'
import { cancelAppointment, getAppointment, loadSettings, markPaymentPaid } from '@/lib/appointments/server'

export const config = { api: { bodyParser: false } }

// POST /api/appointments/stripe-webhook/:token — events from the ACCOUNT'S OWN
// Stripe account (deposits, paid tickets). Signed with the account's whsec_.
// Events: checkout.session.completed, checkout.session.async_payment_succeeded, checkout.session.expired.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).end()
  const token = String(req.query.token || '')
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return res.status(404).end()
  const db = supabaseAdmin()
  const { data: row } = await db.from('appointment_settings').select('user_id, stripe_webhook_secret, stripe_secret_key').eq('stripe_webhook_token', token).maybeSingle()
  const s = row as { user_id: string; stripe_webhook_secret: string | null; stripe_secret_key: string | null } | null
  if (!s) return res.status(404).end()
  const whsec = decryptSettingSecret(s.user_id, 'stripe_webhook_secret', s.stripe_webhook_secret)
  const key = decryptSettingSecret(s.user_id, 'stripe_secret_key', s.stripe_secret_key)
  if (!whsec || !key) return res.status(400).json({ error: 'Webhook not configured' })
  let event
  try {
    const buf = await readRawBody(req)
    event = stripeClient(key).webhooks.constructEvent(buf, String(req.headers['stripe-signature'] || ''), whsec)
  } catch {
    return res.status(400).json({ error: 'Invalid signature' })
  }
  try {
    const session = event.data.object as { metadata?: Record<string, string>; client_reference_id?: string | null; payment_status?: string }
    const paymentId = session?.metadata?.wabek_payment_id || session?.client_reference_id || ''
    if (!/^[0-9a-f-]{36}$/i.test(paymentId)) return res.status(200).json({ ignored: true })
    const { data: pay } = await db.from('appointment_payments').select('id, user_id, kind, ref_id, status').eq('id', paymentId).eq('user_id', s.user_id).maybeSingle()
    const p = pay as { id: string; user_id: string; kind: string; ref_id: string; status: string } | null
    if (!p) return res.status(200).json({ ignored: true })
    if ((event.type === 'checkout.session.completed' && session.payment_status === 'paid') || event.type === 'checkout.session.async_payment_succeeded') {
      await markPaymentPaid(db, p.id)
    } else if (event.type === 'checkout.session.expired' && p.status === 'pending') {
      await db.from('appointment_payments').update({ status: 'expired' }).eq('id', p.id).eq('status', 'pending')
      // Only the payment page the booking still waits for: a newer one may be open.
      const settings = await loadSettings(db, s.user_id)
      if (p.kind === 'deposit') {
        const a = await getAppointment(db, s.user_id, p.ref_id)
        if (a && a.status === 'pending_payment' && a.payment_id === p.id) await cancelAppointment(db, settings, a, { by: 'system', reason: 'deposit_unpaid', kind: 'hold_expired' })
      } else {
        const { data: reg } = await db.from('event_registrations').select('*').eq('id', p.ref_id).eq('status', 'pending_payment').eq('payment_id', p.id).maybeSingle()
        if (reg) await cancelRegistration(db, settings, reg as RegistrationRow, 'unpaid')
      }
    }
    return res.status(200).json({ received: true })
  } catch (e) {
    console.error('[appointments] stripe webhook error:', (e as Error)?.message)
    return res.status(500).json({ error: 'Processing failed' })
  }
}
