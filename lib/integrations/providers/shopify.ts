// Shopify — connected with a custom app's Admin API access token (Shopify
// admin → Settings → Apps and sales channels → Develop apps). The merchant
// pastes the shop domain, the Admin API access token (shpat_…) and the app's
// API secret key (signs webhooks). Webhooks are registered through the API.
//
// Scopes the custom app needs: read_orders, write_orders, read_customers,
// read_products, read_fulfillments, write_merchant_managed_fulfillment_orders
// (to add tracking), read_checkouts (abandoned checkouts).
//
// Docs: https://shopify.dev/docs/api/admin-rest/2024-10
import { createHmac } from 'crypto'
import type {
  ConnectorContext, InboundEvent, NormalizedCart, NormalizedCustomer, NormalizedOrder, NormalizedProduct, Page, StoreConnector,
} from '../types'
import { ConnectorError } from '../types'
import { callingCode, ensureOk, fullName, header, normalizePhone, num, parseJson, safeEqual, str } from '../util'

export const SHOPIFY_API_VERSION = '2024-10'

/* eslint-disable @typescript-eslint/no-explicit-any */
type Obj = Record<string, any>

export const SHOPIFY_TOPICS = [
  'orders/create', 'orders/updated', 'orders/cancelled', 'orders/fulfilled',
  'customers/create', 'customers/update', 'checkouts/create', 'checkouts/update', 'app/uninstalled', 'fulfillments/update',
]

/** "My Store.myshopify.com/" / "https://x.myshopify.com/admin" → "x.myshopify.com". */
export function shopDomain(raw: unknown): string {
  const s = str(raw).trim().toLowerCase().replace(/^https?:\/\//, '').split('/')[0]
  if (!s) return ''
  return s.includes('.') ? s : `${s}.myshopify.com`
}

function base(ctx: ConnectorContext): string {
  const shop = shopDomain(ctx.settings.shop_domain)
  if (!/^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/.test(shop)) throw new ConnectorError('invalid_settings', 'Invalid Shopify shop domain')
  return `https://${shop}/admin/api/${SHOPIFY_API_VERSION}`
}

async function call<T = Obj>(ctx: ConnectorContext, path: string, init: { method?: string; query?: Obj; json?: unknown } = {}) {
  const r = await ctx.http<T>({
    url: `${base(ctx)}${path}`, method: init.method, query: init.query, json: init.json,
    headers: { 'X-Shopify-Access-Token': ctx.credentials.access_token || '' },
  })
  return ensureOk(r, `Shopify ${path}`)
}

/** page_info of the rel="next" Link header, or null. */
export function nextPageInfo(link: string | undefined): string | null {
  if (!link) return null
  for (const part of link.split(',')) {
    if (/rel="?next"?/.test(part)) {
      const m = /page_info=([^&>]+)/.exec(part)
      if (m) return decodeURIComponent(m[1])
    }
  }
  return null
}

/** Where a number written without its country code belongs: the address, else the shop's country, else the account's. */
const codeOf = (ctx: ConnectorContext | undefined, ...countries: unknown[]) =>
  [...countries, ctx?.settings.shop_country].map(callingCode).find(Boolean) || ctx?.countryCode

function mapCustomer(c: Obj | null | undefined, ctx?: ConnectorContext, fallback: { phone?: unknown; country?: unknown } = {}): NormalizedCustomer {
  const o = c || {}
  const addr = o.default_address || {}
  const cc = codeOf(ctx, fallback.country, addr.country_code)
  return {
    externalId: str(o.id),
    name: fullName(o.first_name, o.last_name, str(addr.name)),
    firstName: o.first_name || undefined,
    lastName: o.last_name || undefined,
    phone: normalizePhone(o.phone || addr.phone, cc) || normalizePhone(fallback.phone, cc),
    email: o.email || undefined,
    tags: o.tags ? str(o.tags).split(',').map(s => s.trim()).filter(Boolean) : undefined,
    createdAt: o.created_at || undefined,
    updatedAt: o.updated_at || undefined,
  }
}

export function mapOrder(o: Obj, ctx?: ConnectorContext): NormalizedOrder {
  const fin = str(o.financial_status)
  const ful = str(o.fulfillment_status)
  const gateways: string[] = (o.payment_gateway_names || []).map(str)
  const isCod = gateways.some(g => /(cash on delivery|\bcod\b|cash_on_delivery|kap[ıi]da)/i.test(g))
  const sent = ((o.fulfillments || []) as Obj[]).filter(x => x.status !== 'cancelled')
  const stage = o.cancelled_at ? 'cancelled'
    : fin === 'refunded' ? 'refunded'
    : ful === 'fulfilled' ? (sent.length && sent.every(x => x.shipment_status === 'delivered') ? 'delivered' : 'shipped')
    : ful === 'partial' ? 'processing'
    : fin === 'paid' || fin === 'partially_paid' || fin === 'authorized' ? 'confirmed'
    : fin === 'voided' ? 'cancelled'
    : 'pending'
  const ship = o.shipping_address || {}
  const f = sent.find(x => x.tracking_number) || {}
  const country = ship.country_code || o.billing_address?.country_code
  const customer = mapCustomer(o.customer, ctx, { phone: o.phone || ship.phone || o.billing_address?.phone, country })
  if (!customer.name) customer.name = str(ship.name || o.billing_address?.name)
  if (!customer.email && o.email) customer.email = str(o.email)
  return {
    externalId: str(o.id),
    number: str(o.name || o.order_number),
    stage,
    providerStatus: [fin, ful].filter(Boolean).join(' / '),
    paymentMethod: gateways.join(', '),
    isCod,
    paid: fin === 'paid',
    total: { amount: num(o.total_price), currency: str(o.currency || o.presentment_currency) },
    taxTotal: o.total_tax === undefined ? undefined : num(o.total_tax),
    shippingTotal: num(o.total_shipping_price_set?.shop_money?.amount ?? (o.shipping_lines || []).reduce((n: number, l: Obj) => n + num(l.discounted_price ?? l.price), 0)),
    taxIncluded: typeof o.taxes_included === 'boolean' ? o.taxes_included : undefined,
    customer,
    shippingAddress: o.shipping_address ? {
      name: ship.name, phone: normalizePhone(ship.phone, codeOf(ctx, country)), line1: ship.address1, line2: ship.address2 || undefined,
      city: ship.city, region: ship.province || undefined, postalCode: ship.zip || undefined, country: ship.country_code || undefined,
    } : undefined,
    items: (o.line_items || []).map((i: Obj) => ({
      externalId: str(i.id), sku: i.sku || undefined, name: str(i.name || i.title), quantity: num(i.quantity, 1),
      unitPrice: num(i.price), total: num(i.price) * num(i.quantity, 1),
    })),
    trackingNumber: f.tracking_number || undefined,
    trackingUrl: f.tracking_url || undefined,
    carrier: f.tracking_company || undefined,
    orderUrl: o.order_status_url || undefined,
    createdAt: o.created_at || undefined,
    updatedAt: o.updated_at || undefined,
  }
}

function mapCheckout(c: Obj, ctx?: ConnectorContext): NormalizedCart {
  const customer = mapCustomer(c.customer, ctx, {
    phone: c.phone || c.shipping_address?.phone || c.billing_address?.phone, country: c.shipping_address?.country_code || c.billing_address?.country_code,
  })
  if (!customer.email && c.email) customer.email = str(c.email)
  return {
    externalId: str(c.id || c.token),
    customer,
    total: { amount: num(c.total_price), currency: str(c.currency || c.presentment_currency) },
    items: (c.line_items || []).map((i: Obj) => ({ sku: i.sku || undefined, name: str(i.title || i.name), quantity: num(i.quantity, 1), unitPrice: num(i.price) })),
    checkoutUrl: c.abandoned_checkout_url || undefined,
    createdAt: c.created_at || undefined,
    updatedAt: c.updated_at || undefined,
  }
}

async function page<T>(ctx: ConnectorContext, path: string, key: string, map: (o: Obj) => T, cursor?: string | null, filters: Obj = {}): Promise<Page<T>> {
  // With page_info only `limit` (and fields) may be sent.
  const query: Obj = cursor ? { limit: 50, page_info: cursor } : { limit: 50, ...filters }
  const r = await call<Obj>(ctx, path, { query })
  return { items: (r.data?.[key] || []).map((o: Obj) => map(o)), next: nextPageInfo(r.headers.link) }
}

export const connector: StoreConnector = {
  async verify(ctx) {
    const r = await call<Obj>(ctx, '/shop.json')
    const s = r.data?.shop || {}
    return { accountId: shopDomain(s.myshopify_domain || ctx.settings.shop_domain), accountName: str(s.name), settings: s.country_code ? { shop_country: str(s.country_code) } : undefined }
  },

  listOrders(ctx, cursor, since) {
    return page(ctx, '/orders.json', 'orders', o => mapOrder(o, ctx), cursor, { status: 'any', updated_at_min: since || undefined })
  },

  listCustomers(ctx, cursor) {
    return page(ctx, '/customers.json', 'customers', o => mapCustomer(o, ctx), cursor)
  },

  listProducts(ctx, cursor): Promise<Page<NormalizedProduct>> {
    const shop = shopDomain(ctx.settings.shop_domain)
    return page(ctx, '/products.json', 'products', (p: Obj) => {
      const v = p.variants?.[0] || {}
      return {
        externalId: str(p.id), name: str(p.title), sku: v.sku || undefined,
        price: { amount: num(v.price), currency: '' },
        stock: v.inventory_management ? num(v.inventory_quantity) : null,
        url: p.handle ? `https://${shop}/products/${p.handle}` : undefined,
        imageUrl: p.image?.src || undefined, active: p.status ? p.status === 'active' : undefined,
      }
    }, cursor)
  },

  async registerWebhooks(ctx, url) {
    const registered: string[] = []
    for (const topic of SHOPIFY_TOPICS) {
      const r = await ctx.http<Obj>({
        method: 'POST', url: `${base(ctx)}/webhooks.json`,
        headers: { 'X-Shopify-Access-Token': ctx.credentials.access_token || '' },
        json: { webhook: { topic, address: url, format: 'json' } },
      })
      // 422 = this topic/address is already subscribed.
      if (r.ok || r.status === 422) registered.push(topic)
      // Apps made before this topic was used may lack its scope: everything else works without it.
      else if ((r.status === 401 || r.status === 403) && topic !== 'fulfillments/update') ensureOk(r, 'Shopify webhook registration')
    }
    return { registered }
  },

  verifyWebhook(input, ctx) {
    const secret = ctx.credentials.api_secret
    const sig = header(input.headers, 'x-shopify-hmac-sha256')
    if (!secret || !sig) return false
    const expected = createHmac('sha256', secret).update(input.rawBody, 'utf8').digest('base64')
    return safeEqual(sig, expected)
  },

  parseWebhook(input, ctx): InboundEvent[] {
    const topic = header(input.headers, 'x-shopify-topic')
    const body = parseJson(input.rawBody)
    if (!body || typeof body !== 'object') return [{ kind: 'ignored', reason: 'invalid JSON' }]
    if (topic === 'orders/create') return [{ kind: 'order.created', order: mapOrder(body, ctx) }]
    if (topic.startsWith('orders/')) return [{ kind: 'order.updated', order: mapOrder(body, ctx) }]
    // The carrier's news reaches the order through its fulfillment.
    if (topic === 'fulfillments/update') {
      if (body.shipment_status !== 'delivered' || !body.order_id) return [{ kind: 'ignored', reason: `fulfillment ${body.shipment_status || body.status || ''}` }]
      return [{ kind: 'order.stage', orderId: str(body.order_id), stage: 'delivered', trackingNumber: body.tracking_number || undefined, trackingUrl: body.tracking_url || undefined, carrier: body.tracking_company || undefined }]
    }
    if (topic.startsWith('customers/')) return [{ kind: 'customer.upsert', customer: mapCustomer(body, ctx) }]
    // checkouts/* fire for every checkout; only those not completed are abandoned candidates
    // (the caller waits before sending, and skips carts that became orders).
    if (topic.startsWith('checkouts/')) {
      if (body.completed_at) return [{ kind: 'ignored', reason: 'checkout completed' }]
      return [{ kind: 'cart.abandoned', cart: mapCheckout(body, ctx) }]
    }
    if (topic === 'app/uninstalled') return [{ kind: 'app.uninstalled' }]
    return [{ kind: 'ignored', reason: `topic ${topic || 'unknown'}` }]
  },

  async pushOrderStatus(ctx, orderId, stage, extra) {
    const id = encodeURIComponent(orderId)
    if (stage === 'cancelled') {
      await call(ctx, `/orders/${id}/cancel.json`, { method: 'POST', json: {} })
      return
    }
    if (stage === 'shipped' && extra?.trackingNumber) {
      // Fulfillment API: fulfil the open fulfillment orders with tracking info.
      const fo = await call<Obj>(ctx, `/orders/${id}/fulfillment_orders.json`)
      const open = (fo.data?.fulfillment_orders || []).filter((x: Obj) => ['open', 'in_progress'].includes(str(x.status)))
      if (open.length) {
        await call(ctx, '/fulfillments.json', { method: 'POST', json: { fulfillment: {
          line_items_by_fulfillment_order: open.map((x: Obj) => ({ fulfillment_order_id: x.id })),
          tracking_info: { number: extra.trackingNumber, url: extra.trackingUrl, company: extra.carrier },
          notify_customer: false,
        } } })
        return
      }
    }
    // Everything else (COD confirmed, processing, delivered…) → an order tag, keeping existing tags.
    const tag = stage === 'confirmed' ? 'wabek-cod-confirmed' : `wabek-${stage}`
    const cur = await call<Obj>(ctx, `/orders/${id}.json`, { query: { fields: 'id,tags,note' } })
    const tags = str(cur.data?.order?.tags).split(',').map(s => s.trim()).filter(Boolean)
    if (!tags.includes(tag)) tags.push(tag)
    const order: Obj = { id: num(orderId) || orderId, tags: tags.join(', ') }
    if (extra?.note) order.note = [str(cur.data?.order?.note), extra.note].filter(Boolean).join('\n')
    await call(ctx, `/orders/${id}.json`, { method: 'PUT', json: { order } })
  },
}
