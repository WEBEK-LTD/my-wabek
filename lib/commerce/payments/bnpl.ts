// Buy now, pay later: Tabby and Tamara hosted checkouts.
// UNVERIFIED against live merchants: built from their documentation; each
// needs a real merchant key, and both require the merchant to be approved.
//
// Tabby  POST https://api.tabby.ai/api/v2/checkout (Bearer secret key)
//        → { id, status: 'created', configuration.available_products.installments[0].web_url, payment.id }
//        webhook: { id (payment id), status: 'authorized' | 'closed' | 'rejected' | 'expired', order.reference_id }
//        The payment is re-read (GET /api/v2/payments/:id) and an authorized payment is captured.
//        Docs: https://docs.tabby.ai/api-reference/checkout/create-a-session
// Tamara POST https://api.tamara.co/checkout (Bearer API token)
//        → { order_id, checkout_id, checkout_url }
//        notification: { order_id, order_reference_id, order_status: 'approved' | 'declined' | 'expired' } with
//        ?tamaraToken=<HS256 JWT signed with the notification token>; an approved order is authorised
//        (POST /orders/:id/authorise).
//        Docs: https://docs.tamara.co/reference/createcheckoutsession
import type { ProviderAdapter, LinkContext, LinkResult, WebhookInput, WebhookResult, ProviderAccount } from './types'
import { ProviderError, splitName, fetchJson, parseJsonBody, queryParam, header, UUID_RE } from './types'
import { twoDp, verifyHs256Jwt } from './signatures'

const COUNTRY: Record<string, string> = { SAR: 'SA', AED: 'AE', KWD: 'KW', BHD: 'BH', QAR: 'QA', OMR: 'OM' }

// ── Tabby ────────────────────────────────────────────────────────────────────
const TABBY = 'https://api.tabby.ai/api/v2'

export const tabbyAdapter: ProviderAdapter = {
  async createLink(ctx: LinkContext): Promise<LinkResult> {
    const key = ctx.account.secrets.secret_key
    const merchantCode = String(ctx.account.config.merchant_code || '')
    if (!key || !merchantCode) throw new ProviderError('tabby', 'Tabby secret key and merchant code are required')
    const body = {
      payment: {
        amount: twoDp(ctx.amount), currency: ctx.currency, description: ctx.description.slice(0, 200),
        buyer: { phone: `+${String(ctx.order.customer_phone || '').replace(/\D/g, '')}`, name: ctx.order.customer_name || 'Customer', email: `order${ctx.order.number}@example.invalid` },
        shipping_address: { city: ctx.order.address?.city || '-', address: ctx.order.address?.text || '-', zip: '00000' },
        order: {
          reference_id: ctx.paymentId,
          items: ctx.items.map(i => ({ title: i.name.slice(0, 100), quantity: i.quantity, unit_price: twoDp(i.unit_price), category: 'General', reference_id: i.sku || i.product_id || undefined })),
        },
        buyer_history: { registered_since: new Date().toISOString(), loyalty_level: 0 },
      },
      lang: ctx.order.language === 'ar' ? 'ar' : 'en',
      merchant_code: merchantCode,
      merchant_urls: { success: ctx.urls.success, cancel: ctx.urls.cancel, failure: ctx.urls.cancel },
    }
    const r = await fetchJson(`${TABBY}/checkout`, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    const url = r.data?.configuration?.available_products?.installments?.[0]?.web_url
    if (!r.ok || r.data?.status !== 'created' || !url) {
      const reason = r.data?.configuration?.products?.installments?.rejection_reason
      throw new ProviderError('tabby', reason ? `Tabby is not available for this customer (${reason})` : (r.data?.error || `Tabby error ${r.status}`), r.data)
    }
    return { url, providerRef: String(r.data.payment?.id || r.data.id), raw: { session: r.data.id, payment: r.data.payment?.id } }
  },

  async handleWebhook(input: WebhookInput, account: ProviderAccount): Promise<WebhookResult> {
    const key = account.secrets.secret_key
    const n = parseJsonBody(input.rawBody)
    // Optional shared header configured on the Tabby webhook (config.webhook_header_value).
    const expected = String(account.config.webhook_header_value || '')
    if (expected && header(input.headers, 'x-wabek-token') !== expected) return { events: [], unauthorized: true }
    if (!key || !n?.id || !/^[A-Za-z0-9-]{8,80}$/.test(String(n.id))) return { events: [] }
    // Source of truth: the payment as Tabby reports it, not the posted body.
    const r = await fetchJson(`${TABBY}/payments/${encodeURIComponent(n.id)}`, { headers: { Authorization: `Bearer ${key}` } })
    const p = r.data || {}
    const ref = String(p.order?.reference_id || '')
    const paymentId = UUID_RE.test(ref) ? ref : null
    const base = { paymentId, providerRef: String(p.id || n.id), amount: Number(p.amount) || null, method: 'tabby' as const, raw: { status: p.status } }
    const status = String(p.status || '').toUpperCase()
    if (status === 'AUTHORIZED') {
      const cap = await fetchJson(`${TABBY}/payments/${encodeURIComponent(p.id)}/captures`, {
        method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount: String(p.amount), reference_id: ref || undefined }),
      })
      if (cap.ok) return { events: [{ ...base, eventId: `tabby:${p.id}:captured`, status: 'paid' }] }
      return { events: [] }
    }
    if (status === 'CLOSED') return { events: [{ ...base, eventId: `tabby:${p.id}:closed`, status: 'paid' }] }
    if (status === 'REJECTED' || status === 'EXPIRED') return { events: [{ ...base, eventId: `tabby:${p.id}:${status}`, status: status === 'EXPIRED' ? 'expired' : 'failed' }] }
    return { events: [] }
  },
}

// ── Tamara ───────────────────────────────────────────────────────────────────
const tamaraHost = (test: boolean) => (test ? 'https://api-sandbox.tamara.co' : 'https://api.tamara.co')

export const tamaraAdapter: ProviderAdapter = {
  async createLink(ctx: LinkContext): Promise<LinkResult> {
    const token = ctx.account.secrets.api_token
    if (!token) throw new ProviderError('tamara', 'Tamara API token is required')
    const country = COUNTRY[ctx.currency]
    if (!country) throw new ProviderError('tamara', 'Tamara does not support this currency')
    const name = splitName(ctx.order.customer_name)
    const money = (n: number) => ({ amount: Number(twoDp(n)), currency: ctx.currency })
    const address = { first_name: name.first, last_name: name.last, line1: ctx.order.address?.text || '-', city: ctx.order.address?.city || '-', country_code: country }
    const body = {
      order_reference_id: ctx.paymentId,
      order_number: String(ctx.order.number),
      total_amount: money(ctx.amount),
      description: ctx.description.slice(0, 256),
      country_code: country,
      payment_type: 'PAY_BY_INSTALMENTS',
      locale: ctx.order.language === 'ar' ? 'ar_SA' : 'en_US',
      items: [{ reference_id: ctx.order.id, type: 'Physical', name: ctx.description.slice(0, 100), sku: `ORDER-${ctx.order.number}`, quantity: 1, total_amount: money(ctx.amount) }],
      consumer: { first_name: name.first, last_name: name.last, phone_number: `+${String(ctx.order.customer_phone || '').replace(/\D/g, '')}`, email: `order${ctx.order.number}@example.invalid` },
      shipping_address: address,
      billing_address: address,
      tax_amount: money(0),
      shipping_amount: money(0),
      merchant_url: { success: ctx.urls.success, failure: ctx.urls.cancel, cancel: ctx.urls.cancel, notification: ctx.urls.webhook },
    }
    const r = await fetchJson(`${tamaraHost(ctx.account.test_mode)}/checkout`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    if (!r.ok || !r.data?.checkout_url) throw new ProviderError('tamara', r.data?.message || `Tamara error ${r.status}`, r.data)
    return { url: r.data.checkout_url, providerRef: String(r.data.order_id), raw: { order_id: r.data.order_id, checkout_id: r.data.checkout_id } }
  },

  async handleWebhook(input: WebhookInput, account: ProviderAccount): Promise<WebhookResult> {
    const notifToken = account.secrets.notification_token
    const jwt = queryParam(input.query, 'tamaraToken') || header(input.headers, 'authorization').replace(/^Bearer\s+/i, '')
    if (!notifToken || !jwt || !verifyHs256Jwt(jwt, notifToken)) return { events: [], unauthorized: true }
    const n = parseJsonBody(input.rawBody)
    if (!n?.order_id) return { events: [] }
    const ref = String(n.order_reference_id || '')
    const paymentId = UUID_RE.test(ref) ? ref : null
    const base = { paymentId, providerRef: String(n.order_id), method: 'tamara' as const, raw: { order_status: n.order_status } }
    if (n.order_status === 'approved') {
      const r = await fetchJson(`${tamaraHost(account.test_mode)}/orders/${encodeURIComponent(n.order_id)}/authorise`, { method: 'POST', headers: { Authorization: `Bearer ${account.secrets.api_token}`, 'Content-Type': 'application/json' } })
      if (r.ok || r.data?.status === 'authorised') return { events: [{ ...base, eventId: `tamara:${n.order_id}:authorised`, status: 'paid' }] }
      return { events: [] }
    }
    if (n.order_status === 'authorised') return { events: [{ ...base, eventId: `tamara:${n.order_id}:authorised`, status: 'paid' }] }
    if (n.order_status === 'declined' || n.order_status === 'expired') return { events: [{ ...base, eventId: `tamara:${n.order_id}:${n.order_status}`, status: n.order_status === 'expired' ? 'expired' : 'failed' }] }
    return { events: [] }
  },
}
