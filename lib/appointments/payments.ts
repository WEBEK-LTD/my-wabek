// CRM scheduling — deposit / paid-ticket payment links. Server-side.
//
// Small adapter so the booking code does not depend on one payment system:
//   createPaymentLink() → { url, externalId, expiresAt }
//   refreshPayment()    → 'paid' | 'pending' | 'expired'
//   closePayment()      closes the payment page of a booking that is gone
// The built-in provider is Stripe Checkout on the ACCOUNT'S OWN Stripe keys
// (Settings → Appointments → Deposits; secrets encrypted with lib/secret-box
// like reseller own-keys). When the account set Stripe up in Commerce only
// (commerce_payment_accounts), that key is reused; deposit sessions are then
// confirmed by polling (cron / return page) since Stripe sends their events
// to the Commerce webhook, which ignores them. When lib/commerce payment links land, add a
// provider here that calls it and pick it in `providerFor()`.
import Stripe from 'stripe'
import { randomBytes } from 'crypto'
import { supabaseAdmin } from '@/lib/supabase'
import { decryptSecret, encryptSecret } from '@/lib/secret-box'
import { appBaseUrl } from '@/lib/email'
import { decryptAccountSecrets } from '@/lib/commerce/payments'
import { toStripeAmount } from '@/lib/stripe-amount'

type DB = ReturnType<typeof supabaseAdmin>

export const STRIPE_API_VERSION = '2023-10-16' as const
export const STRIPE_SECRET_RE = /^(sk|rk)_(live|test)_[A-Za-z0-9]{10,255}$/
export const STRIPE_WEBHOOK_RE = /^whsec_[A-Za-z0-9+/=]{10,255}$/

type SecretField = 'stripe_secret_key' | 'stripe_webhook_secret'
const aad = (userId: string, f: SecretField) => `appointment_settings:${userId}:${f}`
export const encryptSettingSecret = (userId: string, f: SecretField, plain: string) => encryptSecret(plain, aad(userId, f))
export const decryptSettingSecret = (userId: string, f: SecretField, stored: unknown) => decryptSecret(stored, aad(userId, f))
export const newWebhookToken = () => randomBytes(24).toString('base64url')
export const stripeWebhookUrl = (token: string) => `${appBaseUrl()}/api/appointments/stripe-webhook/${encodeURIComponent(token)}`

export interface PaymentRequest {
  userId: string
  kind: 'deposit' | 'event_ticket'
  refId: string
  amount: number
  currency: string
  description: string
  customerEmail?: string | null
  /** Where the customer lands after paying / cancelling (absolute URLs). */
  successUrl: string
  cancelUrl: string
  holdMinutes: number
}
export interface PaymentLink { paymentId: string; url: string; externalId: string; expiresAt: string }

export interface PaymentProvider {
  name: string
  create(req: PaymentRequest, paymentId: string): Promise<{ url: string; externalId: string; expiresAt: string }>
  check(externalId: string): Promise<'paid' | 'pending' | 'expired'>
  /** Closes an open payment page. 'paid' = the customer was faster. */
  expire(externalId: string): Promise<'paid' | 'pending' | 'expired'>
}

export function stripeClient(secretKey: string): Stripe {
  return new Stripe(secretKey, { apiVersion: STRIPE_API_VERSION, maxNetworkRetries: 1, timeout: 20000 })
}

/** Minutes a payment link stays open: Checkout Sessions last between 30 minutes and 24 hours. */
export const linkMinutes = (holdMinutes: number) => Math.min(24 * 60, Math.max(30, holdMinutes))

function stripeProvider(secretKey: string): PaymentProvider {
  const stripe = stripeClient(secretKey)
  return {
    name: 'stripe',
    async create(req, paymentId) {
      // One minute more than Stripe's 30: the request itself takes a moment.
      const expiresAt = Math.floor(Date.now() / 1000) + Math.max(31, linkMinutes(req.holdMinutes)) * 60
      const session = await stripe.checkout.sessions.create({
        mode: 'payment',
        line_items: [{
          quantity: 1,
          price_data: {
            currency: req.currency.toLowerCase(),
            unit_amount: toStripeAmount(req.amount, req.currency),
            product_data: { name: req.description.slice(0, 250) },
          },
        }],
        ...(req.customerEmail ? { customer_email: req.customerEmail } : {}),
        success_url: req.successUrl,
        cancel_url: req.cancelUrl,
        expires_at: expiresAt,
        client_reference_id: paymentId,
        metadata: { wabek_payment_id: paymentId, wabek_kind: req.kind, wabek_ref: req.refId },
        payment_intent_data: { metadata: { wabek_payment_id: paymentId, wabek_kind: req.kind, wabek_ref: req.refId } },
      }, { idempotencyKey: `wabek-appt-${paymentId}` })
      if (!session.url) throw new Error('Stripe returned no checkout URL')
      return { url: session.url, externalId: session.id, expiresAt: new Date(expiresAt * 1000).toISOString() }
    },
    async check(externalId) {
      const s = await stripe.checkout.sessions.retrieve(externalId)
      if (s.payment_status === 'paid' || s.payment_status === 'no_payment_required') return 'paid'
      if (s.status === 'expired') return 'expired'
      return 'pending'
    },
    async expire(externalId) {
      try {
        await stripe.checkout.sessions.expire(externalId)
        return 'expired'
      } catch {
        // Paid or expired in the meantime: Stripe says which.
        return this.check(externalId)
      }
    },
  }
}

export interface PaymentSettings { stripe_secret_key?: string | null }

/** Stripe secret key: the one saved in Appointments settings, else the Commerce Stripe account's. */
async function stripeKeyFor(db: DB, userId: string, settings: PaymentSettings | null): Promise<string | null> {
  const own = decryptSettingSecret(userId, 'stripe_secret_key', settings?.stripe_secret_key)
  if (own && STRIPE_SECRET_RE.test(own)) return own
  try {
    const { data } = await db.from('commerce_payment_accounts').select('user_id, provider, secrets').eq('user_id', userId).eq('provider', 'stripe').eq('is_active', true).maybeSingle()
    const row = data as { user_id: string; provider: string; secrets: unknown } | null
    const key = row ? decryptAccountSecrets(row.user_id, row.provider, row.secrets).secret_key : null
    return key && STRIPE_SECRET_RE.test(key) ? key : null
  } catch {
    return null // commerce tables not migrated
  }
}

/** The provider for an account, or null when it has no payment method set up. */
export async function providerFor(db: DB, userId: string, settings: PaymentSettings | null): Promise<PaymentProvider | null> {
  const key = await stripeKeyFor(db, userId, settings)
  return key ? stripeProvider(key) : null
}

export const paymentsConfigured = async (db: DB, userId: string, settings: PaymentSettings | null) => !!(await providerFor(db, userId, settings))

/** Creates the payment row + provider link. Throws on provider errors. */
export async function createPaymentLink(db: DB, settings: PaymentSettings | null, req: PaymentRequest): Promise<PaymentLink> {
  const provider = await providerFor(db, req.userId, settings)
  if (!provider) throw new Error('payments_not_configured')
  const { data: row, error } = await db.from('appointment_payments').insert({
    user_id: req.userId, kind: req.kind, ref_id: req.refId, provider: provider.name,
    amount: req.amount, currency: req.currency.toUpperCase(), status: 'pending',
  }).select('id').single()
  if (error || !row) throw new Error(error?.message || 'payment row failed')
  try {
    const link = await provider.create(req, row.id)
    await db.from('appointment_payments').update({ external_id: link.externalId, url: link.url }).eq('id', row.id)
    return { paymentId: row.id, ...link }
  } catch (e) {
    await db.from('appointment_payments').update({ status: 'failed' }).eq('id', row.id)
    throw e
  }
}

/** Re-checks a pending payment with its provider (return page, cron). */
export async function refreshPayment(db: DB, settings: PaymentSettings | null, payment: { id: string; user_id: string; external_id?: string | null; status: string }): Promise<'paid' | 'pending' | 'expired' | 'failed'> {
  if (payment.status !== 'pending' || !payment.external_id) return payment.status as 'paid'
  const provider = await providerFor(db, payment.user_id, settings)
  if (!provider) return 'pending'
  try {
    return await provider.check(payment.external_id)
  } catch (e) {
    const x = e as { type?: string; code?: string; statusCode?: number }
    console.error('[appointments] payment check failed:', [x?.type, x?.code, x?.statusCode].filter(Boolean).join(' '))
    return 'pending'
  }
}

/**
 * The booking behind an open payment is over: its payment page is closed, so
 * nobody pays for something that is gone. 'paid' = the customer already paid;
 * the caller records it (markPaymentPaid).
 */
export async function closePayment(db: DB, settings: PaymentSettings | null, paymentId: string | null | undefined): Promise<'paid' | 'closed'> {
  if (!paymentId) return 'closed'
  const { data } = await db.from('appointment_payments').select('id, user_id, external_id, status').eq('id', paymentId).maybeSingle()
  const p = data as { id: string; user_id: string; external_id: string | null; status: string } | null
  if (!p || p.status !== 'pending') return p?.status === 'paid' ? 'paid' : 'closed'
  const provider = p.external_id ? await providerFor(db, p.user_id, settings) : null
  if (provider) {
    try {
      if ((await provider.expire(p.external_id as string)) === 'paid') return 'paid'
    } catch (e) {
      const x = e as { type?: string; code?: string; statusCode?: number }
      console.error('[appointments] payment could not be closed:', [x?.type, x?.code, x?.statusCode].filter(Boolean).join(' '))
    }
  }
  await db.from('appointment_payments').update({ status: 'expired' }).eq('id', p.id).eq('status', 'pending')
  return 'closed'
}

/** Live test of a Stripe secret key (balance read). Never returns the key or Stripe's message. */
export async function testStripeKey(secretKey: string): Promise<{ ok: true; livemode: boolean } | { ok: false; error: string }> {
  try {
    const b = await stripeClient(secretKey).balance.retrieve()
    return { ok: true, livemode: !!b.livemode }
  } catch (e) {
    const x = e as { type?: string }
    return { ok: false, error: x?.type === 'StripeAuthenticationError' ? 'invalid_key' : 'stripe_unreachable' }
  }
}
