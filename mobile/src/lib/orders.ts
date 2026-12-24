// Commerce orders (web API: pages/api/commerce/orders/*; rules: lib/commerce/status.ts, lib/commerce/constants.ts).

export const ORDER_STATUSES = ['new', 'confirmed', 'paid', 'shipped', 'delivered', 'cancelled', 'returned'] as const
export type OrderStatus = (typeof ORDER_STATUSES)[number]
/** List filters: every status, plus the server's "open" group (new, confirmed, paid, shipped). */
export type OrderFilter = 'all' | 'open' | OrderStatus
export const ORDER_FILTERS: OrderFilter[] = ['open', 'all', 'new', 'confirmed', 'paid', 'shipped', 'delivered', 'cancelled', 'returned']
export const OPEN_STATUSES: OrderStatus[] = ['new', 'confirmed', 'paid', 'shipped']

export interface Address { text?: string | null; city?: string | null; lat?: number | null; lng?: number | null; name?: string | null }

export interface Order {
  id: string
  number: number
  contact_id: string | null
  customer_name: string | null
  customer_phone: string | null
  status: OrderStatus
  payment_status: string
  payment_method: string | null
  currency: string
  subtotal: number
  discount_pct: number
  discount_total: number
  vat_total: number
  delivery_fee: number
  total: number
  amount_paid: number
  address: Address | null
  notes: string | null
  source: string
  approval_status: string
  created_at: string
  updated_at: string
}

export interface OrderItem { id: string; name: string; sku: string | null; image_url: string | null; unit_price: number; quantity: number; line_total: number }
export interface OrderEvent { id: string; type: string; from_value: string | null; to_value: string | null; actor_id: string | null; details: Record<string, unknown> | null; created_at: string }
export interface OrderPayment { id: string; provider: string; method: string | null; amount: number; currency: string; status: string; url: string | null; reference_code: string | null; expires_at: string | null; paid_at: string | null; created_at: string }

export interface OrderDetail {
  order: Order
  items: OrderItem[]
  events: OrderEvent[]
  payments: OrderPayment[]
  zone: { id: string; name: string } | null
  actors: Record<string, string>
  next_statuses: OrderStatus[]
  /** Its discount is undecided or was refused: it can only be cancelled, nothing is paid and the customer gets no message. */
  hold?: 'approval_pending' | 'approval_rejected' | null
}

export interface PayMethods {
  providers: { provider: string; methods: string[]; currencies: string[]; verified: boolean }[]
  manual: string[]
}

type Tone = 'neutral' | 'success' | 'danger' | 'warning' | 'brand' | 'violet'

export const ORDER_TONE: Record<OrderStatus, Tone> = {
  new: 'brand', confirmed: 'violet', paid: 'success', shipped: 'warning', delivered: 'success', cancelled: 'danger', returned: 'neutral',
}
export const PAYMENT_TONE: Record<string, Tone> = {
  unpaid: 'neutral', pending: 'warning', partially_paid: 'warning', paid: 'success', refunded: 'violet', failed: 'danger', expired: 'neutral',
}

/** Statuses that end an order (destructive moves in the "Move to" list). */
export const isDestructive = (s: OrderStatus) => s === 'cancelled' || s === 'returned'

/** Amount still to collect. */
export const amountDue = (o: Pick<Order, 'total' | 'amount_paid'>) => Math.max(0, Math.round(((Number(o.total) || 0) - (Number(o.amount_paid) || 0)) * 1000) / 1000)

/** A payment link can be sent while money is due on a live order. */
export const canRequestPayment = (o: Order) => amountDue(o) > 0 && o.status !== 'cancelled' && o.status !== 'returned' && o.payment_status !== 'refunded'

/** Provider brand names (not translated). */
export const PROVIDER_NAMES: Record<string, string> = {
  stripe: 'Stripe', paymob: 'Paymob', iyzico: 'iyzico', fawry: 'Fawry', moyasar: 'Moyasar', tabby: 'Tabby', tamara: 'Tamara',
}

export const PAY_METHODS = ['card', 'fawry', 'mada', 'stc_pay', 'apple_pay', 'tabby', 'tamara', 'instapay', 'vodafone_cash', 'bank', 'cash_on_delivery', 'cash'] as const

export interface PayOption { provider: string; method: string; manual: boolean }

/** What the "Send payment link" sheet offers: connected providers that accept the order's currency, then manual methods. */
export function payOptions(m: PayMethods | null | undefined, currency: string): PayOption[] {
  if (!m) return []
  const cur = (currency || '').toUpperCase()
  return [
    ...m.providers.filter(p => !p.currencies.length || p.currencies.includes(cur)).flatMap(p => p.methods.map(method => ({ provider: p.provider, method, manual: false }))),
    ...m.manual.map(method => ({ provider: 'manual', method, manual: true })),
  ]
}

/** One-line address. */
export const addressLine = (a: Address | null | undefined) => [a?.text, a?.city].map(x => (x || '').trim()).filter(Boolean).join(', ')

export const mapsUrl = (a: Address | null | undefined) =>
  a && typeof a.lat === 'number' && typeof a.lng === 'number' ? `https://maps.google.com/?q=${a.lat},${a.lng}` : null
