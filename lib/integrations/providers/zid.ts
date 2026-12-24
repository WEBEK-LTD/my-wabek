// Zid (zid.sa) — Saudi store platform. OAuth 2 through WABEK's Zid Partner
// app (ZID_CLIENT_ID / ZID_CLIENT_SECRET). The token answer holds two values:
//   authorization → sent as `Authorization: Bearer …`
//   access_token  → sent as `X-Manager-Token: …`
// Webhooks are registered per store (POST /v1/managers/webhooks). Zid does not
// sign deliveries, so the webhook URL carries the connection's secret token
// (checked by the caller) and `event=` so the handler knows what arrived.
//
// Docs: https://docs.zid.sa (Merchant API, OAuth, Webhooks).
import type {
  ConnectorContext, InboundEvent, NormalizedCart, NormalizedCustomer, NormalizedOrder, OAuthSpec, OrderStage, StoreConnector,
} from '../types'
import { ConnectorError } from '../types'
import { ensureOk, normalizePhone, num, parseJson, stageFromText, str } from '../util'
import { accessToken, expiresAt } from './_oauth'

const OAUTH = 'https://oauth.zid.sa/oauth'
const API = 'https://api.zid.sa/v1'

/* eslint-disable @typescript-eslint/no-explicit-any */
type Obj = Record<string, any>

export const oauth: OAuthSpec = {
  scopes: [],
  authorizeUrl({ clientId, redirectUri, state }) {
    const q = new URLSearchParams({ client_id: clientId, redirect_uri: redirectUri, response_type: 'code', state })
    return `${OAUTH}/authorize?${q}`
  },
  async exchangeCode(http, { clientId, clientSecret, redirectUri, code }) {
    const r = ensureOk(await http<Obj>({ method: 'POST', url: `${OAUTH}/token`, form: {
      grant_type: 'authorization_code', client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri, code,
    } }), 'Zid token exchange')
    const credentials = tokens(r.data)
    const me = await http<Obj>({ url: `${API}/managers/account/profile`, headers: headersFor(credentials) })
    const store = me.data?.user?.store || {}
    return { credentials, accountId: str(store.id), accountName: str(store.title || store.name), settings: { store_id: str(store.id) } }
  },
  async refresh(http, { clientId, clientSecret, credentials }) {
    const r = ensureOk(await http<Obj>({ method: 'POST', url: `${OAUTH}/token`, form: {
      grant_type: 'refresh_token', refresh_token: credentials.refresh_token, client_id: clientId, client_secret: clientSecret,
    } }), 'Zid token refresh')
    return tokens(r.data)
  },
}

function tokens(d: Obj): Record<string, string> {
  return {
    access_token: str(d.access_token), authorization: str(d.authorization),
    refresh_token: str(d.refresh_token), expires_at: expiresAt(d.expires_in),
  }
}

function headersFor(c: Record<string, string>): Record<string, string> {
  return { Authorization: `Bearer ${c.authorization}`, 'X-Manager-Token': c.access_token, 'Accept-Language': 'en' }
}

async function api<T = Obj>(ctx: ConnectorContext, path: string, init: { method?: string; query?: Obj; json?: unknown; form?: Record<string, string> } = {}): Promise<T> {
  await accessToken(ctx, oauth)
  const h = headersFor(ctx.credentials)
  if (ctx.settings.store_id) h['Store-Id'] = str(ctx.settings.store_id)
  const r = await ctx.http<T>({ url: `${API}${path}`, method: init.method, query: init.query, json: init.json, form: init.form, headers: h })
  return ensureOk(r, `Zid ${path}`).data
}

/** Zid order_status.code → stage. */
const STATUS: Record<string, OrderStage> = {
  new: 'pending', preparing: 'processing', ready: 'processing', indelivery: 'shipped', delivered: 'delivered',
  cancelled: 'cancelled', canceled: 'cancelled', reversed: 'refunded', refunded: 'refunded',
}

const PUSH: Partial<Record<OrderStage, string>> = {
  confirmed: 'preparing', processing: 'preparing', shipped: 'indelivery', delivered: 'delivered', cancelled: 'cancelled',
}

function mapCustomer(c: Obj | null | undefined): NormalizedCustomer {
  const o = c || {}
  return {
    externalId: str(o.id),
    name: str(o.name),
    phone: normalizePhone(o.mobile ?? o.phone, '966'),
    email: o.email ? str(o.email) : undefined,
    createdAt: o.created_at || undefined,
  }
}

/** One row of payment.invoice ("shipping", "taxes" …) when the order carries it. */
function invoicePart(o: Obj, ...codes: string[]): number | undefined {
  const row = (Array.isArray(o.payment?.invoice) ? o.payment.invoice : []).find((x: Obj) => codes.includes(str(x?.code).toLowerCase()))
  return row ? num(row.value) : undefined
}

export function mapOrder(o: Obj): NormalizedOrder {
  const code = str(o.order_status?.code || o.status)
  const method = str(o.payment?.method?.code || o.payment?.method?.name || o.payment_method)
  const addr = o.shipping?.address || {}
  const currency = str(o.currency_code || o.currency?.order_currency?.code || 'SAR')
  return {
    externalId: str(o.id),
    number: str(o.code || o.id),
    stage: STATUS[code] || stageFromText(o.order_status?.name || code),
    providerStatus: code,
    paymentMethod: method,
    isCod: /(^cod$|cash_on_delivery|zid_cod|cash)/i.test(method),
    paid: str(o.payment_status) === 'paid' || str(o.payment?.status) === 'paid',
    total: { amount: num(o.order_total ?? o.transaction_amount), currency },
    // verify: Zid's order totals come as a list of { code, value } next to the total
    taxTotal: invoicePart(o, 'taxes', 'tax', 'vat'),
    shippingTotal: invoicePart(o, 'shipping'),
    customer: mapCustomer(o.customer),
    shippingAddress: { line1: str(addr.street || addr.formatted_address), city: str(addr.city?.name || addr.city), district: str(addr.district), country: str(addr.country?.code) || undefined },
    items: (o.products || []).map((p: Obj) => ({
      externalId: str(p.id), sku: p.sku ? str(p.sku) : undefined, name: str(p.name), quantity: num(p.quantity, 1),
      unitPrice: num(p.price), total: num(p.total),
    })),
    trackingNumber: o.shipping?.method?.tracking?.number || undefined,
    trackingUrl: o.shipping?.method?.tracking?.url || undefined,
    carrier: o.shipping?.method?.name || undefined,
    orderUrl: o.order_url || undefined,
    createdAt: o.created_at || undefined,
    updatedAt: o.updated_at || undefined,
  }
}

function mapCart(c: Obj): NormalizedCart {
  return {
    externalId: str(c.id || c.cart_id),
    customer: { externalId: str(c.customer_id), name: str(c.customer_name), phone: normalizePhone(c.customer_mobile ?? c.customer?.mobile, '966'), email: c.customer_email || undefined },
    total: { amount: num(c.cart_total ?? c.total), currency: str(c.currency_code || 'SAR') },
    items: (c.products || []).map((p: Obj) => ({ name: str(p.name), quantity: num(p.quantity, 1), unitPrice: num(p.price) })),
    checkoutUrl: c.url || c.checkout_url || undefined, // verify: field name in abandoned_cart payload
    createdAt: c.created_at || undefined,
    updatedAt: c.updated_at || undefined,
  }
}

const nextOf = (page: number, got: number, size: number) => (got >= size ? String(page + 1) : null)

/** Webhook events WABEK subscribes to. */
export const ZID_EVENTS = ['order.create', 'order.status.update', 'customer.create', 'customer.update', 'abandoned_cart.created'] // verify: abandoned_cart.created

export const connector: StoreConnector = {
  async verify(ctx) {
    const d = await api(ctx, '/managers/account/profile')
    const s = d?.user?.store || {}
    return { accountId: str(s.id), accountName: str(s.title || s.name) }
  },

  async listOrders(ctx, cursor, since) {
    const page = num(cursor, 1) || 1
    const size = 50
    const d = await api(ctx, '/managers/store/orders', { query: { page, per_page: size, date_from: since ? since.slice(0, 10) : undefined } })
    const items = (d.orders || []).map(mapOrder)
    return { items, next: nextOf(page, items.length, size) }
  },

  async listCustomers(ctx, cursor) {
    const page = num(cursor, 1) || 1
    const size = 50
    const d = await api(ctx, '/managers/store/customers', { query: { page, per_page: size } })
    const items = (d.customers || []).map(mapCustomer)
    return { items, next: nextOf(page, items.length, size) }
  },

  async listProducts(ctx, cursor) {
    const page = num(cursor, 1) || 1
    const size = 50
    const d = await api(ctx, '/products/', { query: { page, page_size: size } }) // verify: products list path / Access-Token header
    const items = (d.results || d.products || []).map((p: Obj) => ({
      externalId: str(p.id), name: str(p.name?.en || p.name?.ar || p.name), sku: p.sku || undefined,
      price: { amount: num(p.price), currency: str(p.currency || 'SAR') }, stock: p.is_infinite ? null : num(p.quantity),
      url: p.html_url || undefined, imageUrl: p.images?.[0]?.image?.medium || undefined, active: p.is_published,
    }))
    return { items, next: nextOf(page, items.length, size) }
  },

  async registerWebhooks(ctx, url) {
    const registered: string[] = []
    for (const event of ZID_EVENTS) {
      const target = `${url}${url.includes('?') ? '&' : '?'}event=${encodeURIComponent(event)}`
      try {
        await api(ctx, '/managers/webhooks', { method: 'POST', json: { event, target_url: target, original_id: 'wabek', subscriber: 'WABEK' } })
        registered.push(event)
      } catch (e) {
        // Already subscribed answers 4xx — keep going with the other events.
        if ((e as ConnectorError).code === 'auth_failed') throw e
      }
    }
    return { registered }
  },

  // Zid does not sign webhooks; the caller checks the URL's secret token.
  verifyWebhook() {
    return true
  },

  parseWebhook(input): InboundEvent[] {
    const body = parseJson(input.rawBody)
    if (!body || typeof body !== 'object') return [{ kind: 'ignored', reason: 'invalid JSON' }]
    const q = input.query.event
    const event = str(Array.isArray(q) ? q[0] : q) || str(body.event)
    const data: Obj = body.data && typeof body.data === 'object' ? body.data : body
    if (event === 'order.create') return [{ kind: 'order.created', order: mapOrder(data) }]
    if (event.startsWith('order.')) return [{ kind: 'order.updated', order: mapOrder(data) }]
    if (event.startsWith('customer.')) return [{ kind: 'customer.upsert', customer: mapCustomer(data) }]
    if (event.startsWith('abandoned_cart')) return [{ kind: 'cart.abandoned', cart: mapCart(data) }]
    if (event === 'app.market.application.uninstall') return [{ kind: 'app.uninstalled' }]
    return [{ kind: 'ignored', reason: `event ${event || 'unknown'}` }]
  },

  async pushOrderStatus(ctx, orderId, stage, extra) {
    const status = PUSH[stage]
    if (!status) throw new ConnectorError('unsupported_status', `Zid has no status for ${stage}`)
    const form: Record<string, string> = { order_status: status }
    if (extra?.trackingNumber) form.tracking_number = extra.trackingNumber
    if (extra?.trackingUrl) form.tracking_url = extra.trackingUrl
    await api(ctx, `/managers/store/orders/${encodeURIComponent(orderId)}/change-order-status`, { method: 'POST', form })
  },
}
