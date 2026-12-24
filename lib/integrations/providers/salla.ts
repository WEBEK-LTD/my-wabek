// Salla (salla.sa) — Saudi store platform. OAuth 2 through WABEK's Salla
// Partners app (SALLA_CLIENT_ID / SALLA_CLIENT_SECRET). Webhooks (orders,
// customers, abandoned carts, app.store.authorize) are configured once in the
// Salla Partners app and point at /api/crm-integrations/webhooks/salla; they
// are signed with SALLA_WEBHOOK_SECRET (X-Salla-Signature, hex HMAC-SHA256).
//
// Docs: https://docs.salla.dev (Merchant API v2, OAuth, Webhooks).
import { createHmac } from 'crypto'
import type {
  ConnectorContext, InboundEvent, NormalizedCart, NormalizedCustomer, NormalizedOrder, NormalizedProduct,
  OAuthSpec, OrderStage, Page, StoreConnector, WebhookInput,
} from '../types'
import { ConnectorError } from '../types'
import { ensureOk, fullName, header, joinPhone, normalizePhone, num, parseJson, safeEqual, stageFromText, str } from '../util'
import { accessToken, expiresAt } from './_oauth'

const ACCOUNTS = 'https://accounts.salla.sa/oauth2'
const API = 'https://api.salla.dev/admin/v2'

/* eslint-disable @typescript-eslint/no-explicit-any */
type Obj = Record<string, any>

export const oauth: OAuthSpec = {
  scopes: ['offline_access'],
  authorizeUrl({ clientId, redirectUri, state }) {
    const q = new URLSearchParams({ client_id: clientId, response_type: 'code', redirect_uri: redirectUri, scope: 'offline_access', state })
    return `${ACCOUNTS}/auth?${q}`
  },
  async exchangeCode(http, { clientId, clientSecret, redirectUri, code }) {
    const r = ensureOk(await http<Obj>({ method: 'POST', url: `${ACCOUNTS}/token`, form: {
      grant_type: 'authorization_code', code, client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri, scope: 'offline_access',
    } }), 'Salla token exchange')
    const credentials = tokens(r.data)
    const me = await http<Obj>({ url: `${ACCOUNTS}/user/info`, headers: { Authorization: `Bearer ${credentials.access_token}` } })
    const merchant = me.data?.data?.merchant || {}
    return { credentials, accountId: str(merchant.id), accountName: str(merchant.name) }
  },
  async refresh(http, { clientId, clientSecret, credentials }) {
    const r = ensureOk(await http<Obj>({ method: 'POST', url: `${ACCOUNTS}/token`, form: {
      grant_type: 'refresh_token', refresh_token: credentials.refresh_token, client_id: clientId, client_secret: clientSecret,
    } }), 'Salla token refresh')
    return tokens(r.data)
  },
}

function tokens(d: Obj): Record<string, string> {
  return { access_token: str(d.access_token), refresh_token: str(d.refresh_token), expires_at: expiresAt(d.expires_in) }
}

async function api<T = Obj>(ctx: ConnectorContext, path: string, init: { method?: string; query?: Obj; json?: unknown } = {}): Promise<T> {
  const token = await accessToken(ctx, oauth)
  const r = await ctx.http<T>({ url: `${API}${path}`, method: init.method, query: init.query, json: init.json, headers: { Authorization: `Bearer ${token}` } })
  return ensureOk(r, `Salla ${path}`).data
}

/** Salla status slugs → stage. */
const STATUS: Record<string, OrderStage> = {
  payment_pending: 'pending', under_review: 'pending', in_progress: 'processing', completed: 'confirmed',
  delivering: 'shipped', shipped: 'shipped', delivered: 'delivered', canceled: 'cancelled', cancelled: 'cancelled',
  restoring: 'refunded', restored: 'refunded',
}

/** Stage → the slug WABEK pushes back. */
const PUSH_SLUG: Partial<Record<OrderStage, string>> = {
  confirmed: 'in_progress', processing: 'in_progress', shipped: 'shipped', delivered: 'delivered', cancelled: 'canceled',
}

function mapCustomer(c: Obj | null | undefined): NormalizedCustomer {
  const o = c || {}
  return {
    externalId: str(o.id),
    name: o.name ? str(o.name) : fullName(o.first_name, o.last_name),
    firstName: o.first_name ? str(o.first_name) : undefined,
    lastName: o.last_name ? str(o.last_name) : undefined,
    phone: o.mobile_code ? joinPhone(o.mobile_code, o.mobile) : normalizePhone(o.mobile ?? o.phone, '966'),
    email: o.email ? str(o.email) : undefined,
    createdAt: o.updated_at?.date || undefined,
  }
}

export function mapOrder(o: Obj): NormalizedOrder {
  const slug = str(o.status?.slug || o.status?.customized?.slug || o.status)
  const method = str(o.payment_method || o.payment?.method)
  const amounts = o.amounts || {}
  const total = o.total || amounts.total || {}
  const stage = STATUS[slug] || stageFromText(o.status?.name || slug)
  const ship = o.shipping || o.shipments?.[0] || {}
  const addr = ship.address || ship.pickup_address || {}
  return {
    externalId: str(o.id),
    number: str(o.reference_id || o.id),
    stage,
    providerStatus: slug || str(o.status?.name),
    paymentMethod: method,
    isCod: /^(cod|cash_on_delivery)$/i.test(method) || /cash/i.test(method),
    paid: ['completed', 'delivered', 'shipped', 'delivering', 'in_progress'].includes(slug) && !/^(cod|cash)/i.test(method),
    total: { amount: num(total.amount ?? total), currency: str(total.currency || o.currency || 'SAR') },
    taxTotal: amounts.tax ? num(amounts.tax.amount?.amount ?? amounts.tax.amount) : undefined,
    shippingTotal: amounts.shipping_cost ? num(amounts.shipping_cost) : undefined,
    taxIncluded: (o.items || []).some((i: Obj) => i.amounts?.price_without_tax) && amounts.tax ? false : undefined,
    customer: mapCustomer(o.customer),
    shippingAddress: addr ? { line1: str(addr.street_number || addr.address || addr.shipping_address), city: str(addr.city), country: str(addr.country_code || addr.country) } : undefined,
    items: (o.items || []).map((i: Obj) => ({
      externalId: str(i.id), sku: i.sku ? str(i.sku) : undefined, name: str(i.name), quantity: num(i.quantity, 1),
      unitPrice: num(i.amounts?.price_without_tax ?? i.price), total: num(i.amounts?.total ?? i.total),
    })),
    trackingNumber: ship.tracking_number ? str(ship.tracking_number) : undefined,
    trackingUrl: ship.tracking_link ? str(ship.tracking_link) : undefined,
    carrier: ship.company ? str(ship.company) : undefined,
    orderUrl: o.urls?.customer ? str(o.urls.customer) : undefined,
    createdAt: o.date?.date || o.created_at || undefined,
    updatedAt: o.updated_at?.date || o.updated_at || undefined,
  }
}

function mapCart(c: Obj): NormalizedCart {
  return {
    externalId: str(c.id),
    customer: mapCustomer(c.customer),
    total: { amount: num(c.total?.amount ?? c.total), currency: str(c.total?.currency || 'SAR') },
    items: (c.items || []).map((i: Obj) => ({ name: str(i.name || i.product?.name), quantity: num(i.quantity, 1), unitPrice: num(i.price) })),
    checkoutUrl: c.checkout_url ? str(c.checkout_url) : undefined,
    createdAt: c.created_at?.date || c.created_at || undefined,
    updatedAt: c.updated_at?.date || c.updated_at || undefined,
  }
}

function nextPage(p: Obj | undefined): string | null {
  const cur = num(p?.currentPage, 1)
  const total = num(p?.totalPages, 1)
  return cur < total ? String(cur + 1) : null
}

export const connector: StoreConnector = {
  async verify(ctx) {
    const token = await accessToken(ctx, oauth)
    const r = ensureOk(await ctx.http<Obj>({ url: `${ACCOUNTS}/user/info`, headers: { Authorization: `Bearer ${token}` } }), 'Salla user info')
    const m = r.data?.data?.merchant || {}
    return { accountId: str(m.id), accountName: str(m.name || m.username) }
  },

  async listOrders(ctx, cursor, since) {
    const d = await api(ctx, '/orders', { query: { page: cursor || 1, per_page: 50, from_date: since ? since.slice(0, 10) : undefined } })
    return { items: (d.data || []).map(mapOrder), next: nextPage(d.pagination) }
  },

  async listCustomers(ctx, cursor) {
    const d = await api(ctx, '/customers', { query: { page: cursor || 1 } })
    return { items: (d.data || []).map(mapCustomer), next: nextPage(d.pagination) }
  },

  async listProducts(ctx, cursor): Promise<Page<NormalizedProduct>> {
    const d = await api(ctx, '/products', { query: { page: cursor || 1 } })
    return {
      items: (d.data || []).map((p: Obj) => ({
        externalId: str(p.id), name: str(p.name), sku: p.sku ? str(p.sku) : undefined,
        price: { amount: num(p.price?.amount ?? p.price), currency: str(p.price?.currency || 'SAR') },
        stock: p.unlimited_quantity ? null : num(p.quantity), url: p.urls?.customer || p.url,
        imageUrl: p.main_image || p.thumbnail, active: p.status ? p.status === 'sale' : undefined,
      })),
      next: nextPage(d.pagination),
    }
  },

  // Salla webhooks are subscribed in the Salla Partners app (App → Webhooks),
  // not per store through the API.
  async registerWebhooks() {
    return { registered: [] }
  },

  verifyWebhook(input, ctx) {
    const secret = ctx.platform?.SALLA_WEBHOOK_SECRET
    if (!secret) return false
    const sig = header(input.headers, 'x-salla-signature')
    if (!sig) return false
    const expected = createHmac('sha256', secret).update(input.rawBody, 'utf8').digest('hex')
    return safeEqual(sig.toLowerCase(), expected)
  },

  parseWebhook(input: WebhookInput): InboundEvent[] {
    const body = parseJson(input.rawBody)
    if (!body || typeof body !== 'object') return [{ kind: 'ignored', reason: 'invalid JSON' }]
    const event = str(body.event)
    const data: Obj = body.data || {}
    switch (event) {
      case 'order.created':
        return [{ kind: 'order.created', order: mapOrder(data) }]
      case 'order.updated': case 'order.status.updated': case 'order.payment.updated': case 'order.shipment.created':
      case 'order.cancelled': case 'order.refunded': case 'order.total.price.updated':
        return [{ kind: 'order.updated', order: mapOrder(data.order || data) }]
      case 'customer.created': case 'customer.updated':
        return [{ kind: 'customer.upsert', customer: mapCustomer(data) }]
      case 'abandoned.cart':
        return [{ kind: 'cart.abandoned', cart: mapCart(data) }]
      case 'app.store.authorize': {
        // Easy-mode authorization: Salla pushes the tokens instead of a redirect.
        const exp = num(data.expires)
        return [{
          kind: 'app.authorized', externalAccountId: str(body.merchant),
          credentials: {
            access_token: str(data.access_token), refresh_token: str(data.refresh_token),
            expires_at: exp > 1e9 ? new Date(exp * 1000).toISOString() : expiresAt(exp || 1209600),
          },
        }]
      }
      case 'app.uninstalled':
        return [{ kind: 'app.uninstalled' }]
      default:
        return [{ kind: 'ignored', reason: `event ${event || 'unknown'}` }]
    }
  },

  async pushOrderStatus(ctx, orderId, stage, extra) {
    const slug = PUSH_SLUG[stage]
    if (!slug) throw new ConnectorError('unsupported_status', `Salla has no status for ${stage}`)
    // POST /orders/{id}/status accepts { slug } (or status_id) and an optional note.
    await api(ctx, `/orders/${encodeURIComponent(orderId)}/status`, { method: 'POST', json: { slug, note: extra?.note } })
  },
}
