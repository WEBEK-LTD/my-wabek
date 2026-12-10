// Fawry (Egypt) — "Pay at Fawry" reference number the customer pays at any
// Fawry outlet / app / wallet.
// UNVERIFIED against a live merchant: built from FawryPay's documentation,
// needs a real merchant code + security key (staging host for test mode).
//   POST /ECommerceWeb/Fawry/payments/charge  { paymentMethod: 'PAYATFAWRY', signature, ... }
//   → { statusCode: 200, referenceNumber, expirationTime, ... }
//   server notification V2: POST JSON { fawryRefNumber, merchantRefNumber, orderStatus: 'PAID', messageSignature, ... }
// Docs: https://developer.fawrystaging.com/docs/server-apis/create-payment/pay-at-fawry
import type { ProviderAdapter, LinkContext, LinkResult, WebhookInput, WebhookResult, ProviderAccount } from './types'
import { ProviderError, fetchJson, parseJsonBody, UUID_RE } from './types'
import { fawryChargeSignature, fawryNotificationSignature, safeEqualHex, twoDp } from './signatures'

const host = (test: boolean) => (test ? 'https://atfawry.fawrystaging.com' : 'https://www.atfawry.com')

export const fawryAdapter: ProviderAdapter = {
  async createLink(ctx: LinkContext): Promise<LinkResult> {
    const merchantCode = String(ctx.account.config.merchant_code || '')
    const secureKey = ctx.account.secrets.security_key
    if (!merchantCode || !secureKey) throw new ProviderError('fawry', 'Fawry merchant code and security key are required')
    if (ctx.currency !== 'EGP') throw new ProviderError('fawry', 'Fawry only accepts EGP')
    const customerProfileId = String(ctx.order.customer_phone || '').replace(/\D/g, '').slice(-11)
    const body = {
      merchantCode,
      merchantRefNum: ctx.paymentId,
      customerProfileId,
      customerMobile: customerProfileId.startsWith('01') ? customerProfileId : `0${customerProfileId.slice(-10)}`,
      customerName: ctx.order.customer_name || undefined,
      paymentMethod: 'PAYATFAWRY',
      amount: Number(twoDp(ctx.amount)),
      currencyCode: 'EGP',
      language: ctx.order.language === 'ar' ? 'ar-eg' : 'en-gb',
      description: ctx.description.slice(0, 200),
      paymentExpiry: Date.now() + ctx.ttlMinutes * 60_000,
      chargeItems: [{ itemId: ctx.order.id.slice(0, 36), description: ctx.description.slice(0, 100), price: Number(twoDp(ctx.amount)), quantity: 1 }],
      orderWebHookUrl: ctx.urls.webhook,
      signature: fawryChargeSignature({ merchantCode, merchantRefNum: ctx.paymentId, customerProfileId, paymentMethod: 'PAYATFAWRY', amount: ctx.amount, secureKey }),
    }
    const r = await fetchJson(`${host(ctx.account.test_mode)}/ECommerceWeb/Fawry/payments/charge`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body),
    })
    if (Number(r.data?.statusCode) !== 200 || !r.data?.referenceNumber) throw new ProviderError('fawry', r.data?.statusDescription || `Fawry error ${r.status}`, r.data)
    return {
      url: null, providerRef: String(r.data.referenceNumber), referenceCode: String(r.data.referenceNumber),
      expiresAt: r.data.expirationTime ? new Date(Number(r.data.expirationTime)).toISOString() : new Date(body.paymentExpiry).toISOString(),
      raw: { referenceNumber: r.data.referenceNumber },
    }
  },

  async handleWebhook(input: WebhookInput, account: ProviderAccount): Promise<WebhookResult> {
    const n = parseJsonBody(input.rawBody)
    const secureKey = account.secrets.security_key
    if (!n || !secureKey || !n.messageSignature || !safeEqualHex(fawryNotificationSignature(n, secureKey), String(n.messageSignature))) return { events: [], unauthorized: true }
    const paymentId = UUID_RE.test(String(n.merchantRefNumber || '')) ? String(n.merchantRefNumber) : null
    const base = { eventId: `${n.fawryRefNumber}:${n.orderStatus}`, paymentId, providerRef: String(n.fawryRefNumber || ''), amount: Number(n.paymentAmount) || null, method: 'fawry' as const, raw: { orderStatus: n.orderStatus, fawryRefNumber: n.fawryRefNumber } }
    if (n.orderStatus === 'PAID') return { events: [{ ...base, status: 'paid' }] }
    if (n.orderStatus === 'EXPIRED') return { events: [{ ...base, status: 'expired' }] }
    if (['FAILED', 'CANCELED', 'CANCELLED'].includes(String(n.orderStatus))) return { events: [{ ...base, status: 'failed' }] }
    return { events: [] }
  },
}
