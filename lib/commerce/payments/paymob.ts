// Paymob (Egypt, KSA, UAE, Oman) — Intention API + Unified Checkout.
// UNVERIFIED against a live merchant: built from Paymob's documentation, needs
// a real secret / public key + integration id to confirm.
//   POST https://<region host>/v1/intention/   Authorization: Token <secret_key>
//   → { client_secret, id, ... }
//   checkout: https://<region host>/unifiedcheckout/?publicKey=<public_key>&clientSecret=<client_secret>
//   transaction processed callback: POST { type: 'TRANSACTION', obj: {...} } with ?hmac=<sha512>
// Docs: https://developers.paymob.com/egypt/api-reference/intention-api
import { currencyDecimals } from '../money'
import type { ProviderAdapter, LinkContext, LinkResult, WebhookInput, WebhookResult, ProviderAccount } from './types'
import { ProviderError, minorUnits, splitName, fetchJson, queryParam, parseJsonBody, UUID_RE } from './types'
import { paymobHmac, safeEqualHex } from './signatures'

const HOSTS: Record<string, string> = {
  egypt: 'https://accept.paymob.com', ksa: 'https://ksa.paymob.com', uae: 'https://uae.paymob.com', oman: 'https://oman.paymob.com',
}
export const paymobHost = (region: unknown) => HOSTS[String(region || 'egypt')] || HOSTS.egypt

export const paymobAdapter: ProviderAdapter = {
  async createLink(ctx: LinkContext): Promise<LinkResult> {
    const { secret_key } = ctx.account.secrets
    const publicKey = String(ctx.account.config.public_key || '')
    const integrationIds = String(ctx.account.config.integration_ids || '').split(/[\s,]+/).map(Number).filter(n => Number.isInteger(n) && n > 0)
    if (!secret_key || !publicKey || !integrationIds.length) throw new ProviderError('paymob', 'Paymob secret key, public key and integration id are required')
    const host = paymobHost(ctx.account.config.region)
    const d = currencyDecimals(ctx.currency)
    const amountCents = minorUnits(ctx.amount, d)
    const name = splitName(ctx.order.customer_name)
    const body = {
      amount: amountCents,
      currency: ctx.currency,
      payment_methods: integrationIds,
      // One line for the whole amount: item sums must equal `amount` exactly.
      items: [{ name: ctx.description.slice(0, 50), amount: amountCents, description: ctx.description.slice(0, 255), quantity: 1 }],
      billing_data: {
        first_name: name.first, last_name: name.last, phone_number: `+${String(ctx.order.customer_phone || '').replace(/\D/g, '')}`,
        email: 'NA', apartment: 'NA', street: ctx.order.address?.text?.slice(0, 100) || 'NA', building: 'NA', floor: 'NA',
        city: ctx.order.address?.city || 'NA', country: 'NA', state: 'NA',
      },
      special_reference: ctx.paymentId,
      notification_url: ctx.urls.webhook,
      redirection_url: ctx.urls.success,
      extras: { wabek_payment_id: ctx.paymentId, wabek_order_id: ctx.order.id },
      expiration: Math.max(600, ctx.ttlMinutes * 60),
    }
    const r = await fetchJson(`${host}/v1/intention/`, {
      method: 'POST', headers: { Authorization: `Token ${secret_key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
    if (!r.ok || !r.data?.client_secret) throw new ProviderError('paymob', r.data?.detail || r.data?.message || `Paymob error ${r.status}`, r.data)
    const url = `${host}/unifiedcheckout/?publicKey=${encodeURIComponent(publicKey)}&clientSecret=${encodeURIComponent(r.data.client_secret)}`
    return { url, providerRef: String(r.data.id || r.data.intention_order_id || ctx.paymentId), raw: { id: r.data.id, intention_order_id: r.data.intention_order_id } }
  },

  async handleWebhook(input: WebhookInput, account: ProviderAccount): Promise<WebhookResult> {
    const secret = account.secrets.hmac_secret
    const body = parseJsonBody(input.rawBody)
    const obj = body?.obj
    const hmac = queryParam(input.query, 'hmac')
    if (!secret || !obj || !hmac || !safeEqualHex(paymobHmac(obj, secret), hmac)) return { events: [], unauthorized: true }
    if (body.type !== 'TRANSACTION') return { events: [] }
    const ref = String(obj.order?.merchant_order_id || obj.special_reference || obj.payment_key_claims?.extra?.wabek_payment_id || '')
    const paymentId = UUID_RE.test(ref) ? ref : null
    const d = currencyDecimals(String(obj.currency || 'EGP'))
    const amount = typeof obj.amount_cents === 'number' ? obj.amount_cents / 10 ** d : null
    const base = { eventId: `txn:${obj.id}`, paymentId, providerRef: obj.order?.id ? String(obj.order.id) : null, amount, method: 'card' as const, raw: { id: obj.id, order: obj.order?.id, success: obj.success } }
    if (obj.success === true && obj.pending === false && obj.is_refunded !== true && obj.is_voided !== true) return { events: [{ ...base, status: 'paid' }] }
    if (obj.success === false && obj.pending === false) return { events: [{ ...base, status: 'failed' }] }
    return { events: [] }
  },
}
