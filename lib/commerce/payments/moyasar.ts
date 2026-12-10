// Moyasar (Saudi Arabia) — hosted invoice page with mada, STC Pay, cards and
// Apple Pay (the methods enabled on the merchant's Moyasar account).
// UNVERIFIED against a live merchant: built from Moyasar's documentation,
// needs a real secret key (sk_test_ keys work in test mode).
//   POST https://api.moyasar.com/v1/invoices  (Basic auth: secret key as username)
//   → { id, status: 'initiated', url, ... }
//   webhook: POST { id, type: 'payment_paid' | 'payment_failed', secret_token, data: { id, status, amount, invoice_id, metadata } }
// Docs: https://docs.moyasar.com/api/invoices/01-create-invoice · https://docs.moyasar.com/guides/dashboard/webhooks
import { currencyDecimals } from '../money'
import type { ProviderAdapter, LinkContext, LinkResult, WebhookInput, WebhookResult, ProviderAccount } from './types'
import { ProviderError, minorUnits, fetchJson, parseJsonBody, UUID_RE } from './types'
import { safeEqualStr } from './signatures'

const API = 'https://api.moyasar.com/v1'
const methodOf = (source: unknown) => {
  const t = String((source as { type?: string; company?: string })?.type || '')
  const company = String((source as { company?: string })?.company || '')
  if (t === 'stcpay') return 'stc_pay' as const
  if (t === 'applepay') return 'apple_pay' as const
  if (company === 'mada') return 'mada' as const
  return 'card' as const
}

export const moyasarAdapter: ProviderAdapter = {
  async createLink(ctx: LinkContext): Promise<LinkResult> {
    const key = ctx.account.secrets.secret_key
    if (!key) throw new ProviderError('moyasar', 'Moyasar secret key is required')
    const body = {
      amount: minorUnits(ctx.amount, currencyDecimals(ctx.currency)),
      currency: ctx.currency,
      description: ctx.description.slice(0, 255),
      callback_url: ctx.urls.webhook,
      success_url: ctx.urls.success,
      back_url: ctx.urls.cancel,
      expired_at: new Date(Date.now() + ctx.ttlMinutes * 60_000).toISOString(),
      metadata: { wabek_payment_id: ctx.paymentId, wabek_order_id: ctx.order.id },
    }
    const r = await fetchJson(`${API}/invoices`, {
      method: 'POST', body: JSON.stringify(body),
      headers: { Authorization: 'Basic ' + Buffer.from(`${key}:`).toString('base64'), 'Content-Type': 'application/json' },
    })
    if (!r.ok || !r.data?.url) throw new ProviderError('moyasar', r.data?.message || `Moyasar error ${r.status}`, r.data)
    return { url: r.data.url, providerRef: String(r.data.id), expiresAt: body.expired_at, raw: { id: r.data.id } }
  },

  async handleWebhook(input: WebhookInput, account: ProviderAccount): Promise<WebhookResult> {
    const e = parseJsonBody(input.rawBody)
    const secret = account.secrets.webhook_secret
    if (!e || !secret || !safeEqualStr(String(e.secret_token || ''), secret)) return { events: [], unauthorized: true }
    const p = e.data || {}
    const meta = p.metadata || {}
    const paymentId = UUID_RE.test(String(meta.wabek_payment_id || '')) ? String(meta.wabek_payment_id) : null
    const d = currencyDecimals(String(p.currency || 'SAR'))
    const base = { eventId: String(e.id || `${p.id}:${e.type}`), paymentId, providerRef: p.invoice_id ? String(p.invoice_id) : null, amount: typeof p.amount === 'number' ? p.amount / 10 ** d : null, method: methodOf(p.source), raw: { type: e.type, payment: p.id } }
    if (e.type === 'payment_paid' && p.status === 'paid') return { events: [{ ...base, status: 'paid' }] }
    if (e.type === 'payment_failed') return { events: [{ ...base, status: 'failed' }] }
    return { events: [] }
  },
}
