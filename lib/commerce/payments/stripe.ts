// Stripe (the account's OWN keys, like resellers' own Stripe in lib/reseller-stripe.ts).
// Payment link = a Checkout Session (mode=payment) that expires after the TTL
// (Stripe allows 30 min – 24 h). Webhook: checkout.session.completed /
// checkout.session.async_payment_succeeded / *_failed / checkout.session.expired,
// verified with the account's whsec_ secret.
// Docs: https://docs.stripe.com/api/checkout/sessions/create · https://docs.stripe.com/webhooks
import Stripe from 'stripe'
import { currencyDecimals } from '../money'
import type { ProviderAdapter, LinkContext, LinkResult, WebhookInput, WebhookResult, ProviderAccount } from './types'
import { ProviderError, minorUnits, header, UUID_RE } from './types'

const API_VERSION = '2023-10-16' as const

function client(account: ProviderAccount) {
  const key = account.secrets.secret_key
  if (!key) throw new ProviderError('stripe', 'Stripe secret key missing')
  return new Stripe(key, { apiVersion: API_VERSION, maxNetworkRetries: 1, timeout: 15000 })
}

// Stripe: 3-decimal currencies are sent in thousandths with a trailing 0 (KWD 1.235 → 1230).
function stripeAmount(amount: number, currency: string): number {
  const d = currencyDecimals(currency)
  if (d === 3) return Math.round(amount * 100) * 10
  return minorUnits(amount, d)
}

export const stripeAdapter: ProviderAdapter = {
  async createLink(ctx: LinkContext): Promise<LinkResult> {
    const stripe = client(ctx.account)
    const ttl = Math.min(24 * 60, Math.max(31, ctx.ttlMinutes))
    try {
      const session = await stripe.checkout.sessions.create({
        mode: 'payment',
        line_items: [{
          quantity: 1,
          price_data: { currency: ctx.currency.toLowerCase(), unit_amount: stripeAmount(ctx.amount, ctx.currency), product_data: { name: ctx.description.slice(0, 250) } },
        }],
        success_url: ctx.urls.success,
        cancel_url: ctx.urls.cancel,
        client_reference_id: ctx.paymentId,
        metadata: { wabek_payment_id: ctx.paymentId, wabek_order_id: ctx.order.id, wabek_order_number: String(ctx.order.number) },
        payment_intent_data: { metadata: { wabek_payment_id: ctx.paymentId, wabek_order_id: ctx.order.id } },
        expires_at: Math.floor(Date.now() / 1000) + ttl * 60,
        locale: (['ar', 'fr', 'tr', 'en'].includes(ctx.order.language) ? ctx.order.language : 'auto') as Stripe.Checkout.SessionCreateParams.Locale,
      })
      return { url: session.url, providerRef: session.id, expiresAt: new Date((session.expires_at || 0) * 1000).toISOString(), raw: { id: session.id } }
    } catch (e) {
      throw new ProviderError('stripe', (e as Error)?.message || 'Stripe error')
    }
  },

  async handleWebhook(input: WebhookInput, account: ProviderAccount): Promise<WebhookResult> {
    const secret = account.secrets.webhook_secret
    const sig = header(input.headers, 'stripe-signature')
    if (!secret || !sig) return { events: [], unauthorized: true }
    let event: Stripe.Event
    try {
      event = Stripe.webhooks.constructEvent(input.rawBody, sig, secret)
    } catch {
      return { events: [], unauthorized: true }
    }
    if (!event.type.startsWith('checkout.session.')) return { events: [] }
    const s = event.data.object as Stripe.Checkout.Session
    const paymentId = s.metadata?.wabek_payment_id || (UUID_RE.test(String(s.client_reference_id || '')) ? s.client_reference_id : null)
    const d = currencyDecimals(String(s.currency || 'usd').toUpperCase())
    const amount = typeof s.amount_total === 'number' ? s.amount_total / 10 ** d : null
    const base = { eventId: event.id, paymentId, providerRef: s.id, amount, method: 'card' as const, raw: { event: event.type, session: s.id, payment_intent: s.payment_intent } }
    if ((event.type === 'checkout.session.completed' && s.payment_status === 'paid') || event.type === 'checkout.session.async_payment_succeeded') return { events: [{ ...base, status: 'paid' }] }
    if (event.type === 'checkout.session.async_payment_failed') return { events: [{ ...base, status: 'failed' }] }
    if (event.type === 'checkout.session.expired') return { events: [{ ...base, status: 'expired' }] }
    return { events: [] }
  },
}

/** Live check of a secret key when it is saved (account id / name for the settings card). */
export async function verifyStripeKey(secretKey: string): Promise<{ ok: true; accountId: string; name: string | null; livemode: boolean } | { ok: false; error: string }> {
  try {
    const stripe = new Stripe(secretKey, { apiVersion: API_VERSION, timeout: 10000 })
    const acct = await stripe.accounts.retrieve()
    return { ok: true, accountId: acct.id, name: acct.settings?.dashboard?.display_name || acct.business_profile?.name || null, livemode: secretKey.includes('_live_') }
  } catch (e) {
    return { ok: false, error: (e as Error)?.message || 'Stripe rejected the key' }
  }
}
