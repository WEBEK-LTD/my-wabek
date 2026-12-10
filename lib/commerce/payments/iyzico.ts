// iyzico (Turkey) — Checkout Form (hosted payment page).
// UNVERIFIED against a live merchant: built from iyzico's documentation,
// needs a real API key / secret key (sandbox keys work on sandbox-api.iyzipay.com).
//   POST /payment/iyzipos/checkoutform/initialize/auth/ecom  (IYZWSv2 auth)
//   → { status: 'success', token, paymentPageUrl, tokenExpireTime }
//   The customer's browser is POSTed back to callbackUrl with `token`; the
//   result is read with POST /payment/iyzipos/checkoutform/auth/ecom/detail.
// Docs: https://docs.iyzico.com/en/payment-methods/checkoutform
import { randomBytes } from 'crypto'
import type { ProviderAdapter, LinkContext, LinkResult, WebhookInput, WebhookResult, ProviderAccount } from './types'
import { ProviderError, splitName, fetchJson, UUID_RE } from './types'
import { iyzicoAuthHeader, twoDp } from './signatures'

const host = (test: boolean) => (test ? 'https://sandbox-api.iyzipay.com' : 'https://api.iyzipay.com')

async function call(account: ProviderAccount, path: string, payload: Record<string, unknown>) {
  const { api_key, secret_key } = account.secrets
  if (!api_key || !secret_key) throw new ProviderError('iyzico', 'iyzico API key and secret key are required')
  const body = JSON.stringify(payload)
  const rnd = `${Date.now()}${randomBytes(4).toString('hex')}`
  return fetchJson(`${host(account.test_mode)}${path}`, {
    method: 'POST', body,
    headers: { Authorization: iyzicoAuthHeader(api_key, secret_key, path, body, rnd), 'x-iyzi-rnd': rnd, 'Content-Type': 'application/json', Accept: 'application/json' },
  })
}

export const iyzicoAdapter: ProviderAdapter = {
  async createLink(ctx: LinkContext): Promise<LinkResult> {
    const name = splitName(ctx.order.customer_name)
    const price = twoDp(ctx.amount)
    const address = { contactName: `${name.first} ${name.last}`, city: ctx.order.address?.city || 'Istanbul', country: 'Turkey', address: ctx.order.address?.text || 'WhatsApp order' }
    const payload = {
      locale: ctx.order.language === 'tr' ? 'tr' : 'en',
      conversationId: ctx.paymentId,
      price, paidPrice: price, currency: ctx.currency,
      basketId: ctx.paymentId,
      paymentGroup: 'PRODUCT',
      callbackUrl: ctx.urls.webhook,
      enabledInstallments: [1, 2, 3, 6, 9],
      buyer: {
        id: ctx.order.id, name: name.first, surname: name.last,
        gsmNumber: `+${String(ctx.order.customer_phone || '').replace(/\D/g, '')}`,
        email: `order${ctx.order.number}@example.invalid`, identityNumber: '11111111111',
        registrationAddress: address.address, city: address.city, country: address.country,
      },
      shippingAddress: address,
      billingAddress: address,
      // One basket line for the whole amount: basket prices must add up to `price`.
      basketItems: [{ id: ctx.order.id, name: ctx.description.slice(0, 100), category1: 'Order', itemType: 'PHYSICAL', price }],
    }
    const r = await call(ctx.account, '/payment/iyzipos/checkoutform/initialize/auth/ecom', payload)
    if (r.data?.status !== 'success' || !r.data?.paymentPageUrl) throw new ProviderError('iyzico', r.data?.errorMessage || `iyzico error ${r.status}`, r.data)
    const expires = r.data.tokenExpireTime ? new Date(Date.now() + Number(r.data.tokenExpireTime) * 1000).toISOString() : null
    return { url: r.data.paymentPageUrl, providerRef: String(r.data.token), expiresAt: expires, raw: { token: r.data.token } }
  },

  // Browser callback (form POST with `token`): the result is fetched from iyzico, never trusted from the request.
  async handleWebhook(input: WebhookInput, account: ProviderAccount): Promise<WebhookResult> {
    const form = new URLSearchParams(input.rawBody.toString('utf8'))
    let token = form.get('token') || ''
    if (!token) { try { token = String(JSON.parse(input.rawBody.toString('utf8') || '{}').token || '') } catch { token = '' } }
    if (!token || token.length > 200) return { events: [], redirect: 'failed' }
    const r = await call(account, '/payment/iyzipos/checkoutform/auth/ecom/detail', { locale: 'en', token })
    const d = r.data || {}
    const paymentId = UUID_RE.test(String(d.conversationId || d.basketId || '')) ? String(d.conversationId || d.basketId) : null
    if (d.status === 'success' && d.paymentStatus === 'SUCCESS') {
      return { redirect: 'success', events: [{ eventId: `pay:${d.paymentId || token}`, status: 'paid', paymentId, providerRef: token, amount: Number(d.paidPrice) || null, method: 'card', raw: { paymentId: d.paymentId } }] }
    }
    return { redirect: 'failed', events: d.paymentStatus === 'FAILURE' ? [{ eventId: `fail:${token}`, status: 'failed', paymentId, providerRef: token, raw: { errorMessage: d.errorMessage } }] : [] }
  },
}
