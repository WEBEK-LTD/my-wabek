// Shared types of the payment provider adapters (lib/commerce/payments/*).
import type { PaymentMethod, PaymentProvider } from '../constants'

export interface ProviderAccount {
  id: string
  user_id: string
  provider: PaymentProvider
  test_mode: boolean
  secrets: Record<string, string>
  config: Record<string, unknown>
  webhook_token: string
}

export interface LinkContext {
  account: ProviderAccount
  paymentId: string
  order: {
    id: string; number: number; currency: string; customer_name: string | null; customer_phone: string | null
    language: string; payment_reference: string | null; address: { text?: string | null; city?: string | null } | null
  }
  items: { name: string; sku: string | null; unit_price: number; quantity: number; product_id: string | null }[]
  amount: number
  currency: string
  method?: PaymentMethod | null
  description: string
  urls: { success: string; cancel: string; webhook: string }
  /** Link lifetime (minutes). */
  ttlMinutes: number
}

export interface LinkResult {
  url?: string | null
  providerRef: string
  referenceCode?: string | null
  expiresAt?: string | null
  raw?: Record<string, unknown>
}

export interface WebhookInput {
  method: string
  headers: Record<string, string | string[] | undefined>
  query: Record<string, string | string[] | undefined>
  rawBody: Buffer
}

export interface PaymentEvent {
  /** Unique id of the provider event (idempotency). */
  eventId: string
  status: 'paid' | 'failed' | 'expired'
  /** Our commerce_payments.id when the provider echoes it back (metadata / merchant reference). */
  paymentId?: string | null
  providerRef?: string | null
  amount?: number | null
  method?: PaymentMethod | null
  raw?: Record<string, unknown>
}

export interface WebhookResult {
  events: PaymentEvent[]
  /** Browser callbacks (iyzico) are answered with a redirect to the result page. */
  redirect?: 'success' | 'failed'
  /** Signature / token check failed. */
  unauthorized?: boolean
}

export interface ProviderAdapter {
  createLink(ctx: LinkContext): Promise<LinkResult>
  handleWebhook(input: WebhookInput, account: ProviderAccount): Promise<WebhookResult>
  /** Ends a link before its time, at providers that can. */
  cancelLink?(providerRef: string, account: ProviderAccount): Promise<void>
}

export class ProviderError extends Error {
  constructor(public provider: string, message: string, public detail?: unknown) { super(message) }
}

/** Minor units for an amount (2 or 3 decimals currencies, 0 for IQD/LBP). */
export function minorUnits(amount: number, decimals: number): number {
  return Math.round(Number(amount) * 10 ** decimals)
}

export function splitName(full: string | null | undefined): { first: string; last: string } {
  const parts = String(full || '').trim().split(/\s+/).filter(Boolean)
  if (!parts.length) return { first: 'Customer', last: 'WhatsApp' }
  return { first: parts[0].slice(0, 50), last: (parts.slice(1).join(' ') || parts[0]).slice(0, 50) }
}

export async function fetchJson(url: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<{ status: number; ok: boolean; data: any }> {
  const { timeoutMs = 15000, ...rest } = init
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const r = await fetch(url, { ...rest, signal: ctrl.signal })
    const text = await r.text()
    let data: any = null
    try { data = text ? JSON.parse(text) : null } catch { data = { raw: text.slice(0, 500) } }
    return { status: r.status, ok: r.ok, data }
  } finally {
    clearTimeout(t)
  }
}

export const header = (h: WebhookInput['headers'], name: string): string => {
  const v = h[name.toLowerCase()]
  return Array.isArray(v) ? String(v[0] || '') : String(v || '')
}
export const queryParam = (q: WebhookInput['query'], name: string): string => {
  const v = q[name]
  return Array.isArray(v) ? String(v[0] || '') : String(v || '')
}
export const parseJsonBody = (raw: Buffer): any => { try { return JSON.parse(raw.toString('utf8') || '{}') } catch { return null } }
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
