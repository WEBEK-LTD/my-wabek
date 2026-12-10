// ikas (ikas.com) — Turkish store platform. Private app credentials (ikas
// admin → Ayarlar → Geliştirici / Private apps): client id + secret,
// exchanged for a short-lived token with the client_credentials grant at
// https://<store>.myikas.com/api/admin/oauth/token. Admin API is GraphQL.
// Webhooks are registered with the saveWebhook mutation.
//
// Docs: https://ikas.dev/docs (Admin API, Webhooks).
import type {
  ConnectorContext, InboundEvent, NormalizedCart, NormalizedCustomer, NormalizedOrder, OrderStage, StoreConnector,
} from '../types'
import { ConnectorError } from '../types'
import { ensureOk, fullName, normalizePhone, num, parseJson, stageFromText, str } from '../util'
import { expiresAt } from './_oauth'

const GRAPHQL = 'https://api.myikas.com/api/v1/admin/graphql'

/* eslint-disable @typescript-eslint/no-explicit-any */
type Obj = Record<string, any>

function storeName(ctx: ConnectorContext): string {
  const s = str(ctx.settings.store_name).trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\.myikas\.com.*$/, '')
  if (!/^[a-z0-9-]+$/.test(s)) throw new ConnectorError('invalid_settings', 'Invalid ikas store name')
  return s
}

/** Cached client_credentials token; refreshed 2 minutes before expiry. */
async function token(ctx: ConnectorContext): Promise<string> {
  const c = ctx.credentials
  const exp = c.expires_at ? Date.parse(c.expires_at) : 0
  if (c.access_token && exp - Date.now() > 120_000) return c.access_token
  const r = ensureOk(await ctx.http<Obj>({
    method: 'POST', url: `https://${storeName(ctx)}.myikas.com/api/admin/oauth/token`,
    form: { grant_type: 'client_credentials', client_id: c.client_id || '', client_secret: c.client_secret || '' },
  }), 'ikas token')
  ctx.credentials = { ...c, access_token: str(r.data?.access_token), expires_at: expiresAt(r.data?.expires_in) }
  await ctx.onCredentials?.(ctx.credentials)
  return ctx.credentials.access_token
}

async function gql<T = Obj>(ctx: ConnectorContext, query: string, variables: Obj = {}): Promise<T> {
  const r = ensureOk(await ctx.http<Obj>({
    method: 'POST', url: GRAPHQL, json: { query, variables }, headers: { Authorization: `Bearer ${await token(ctx)}` },
  }), 'ikas GraphQL')
  if (r.data?.errors?.length) throw new ConnectorError('provider_error', str(r.data.errors[0]?.message).slice(0, 300))
  return r.data?.data as T
}

const ORDER_FIELDS = `id orderNumber status orderPaymentStatus orderPackageStatus totalFinalPrice currencyCode createdAt updatedAt
  customer { id firstName lastName email phone }
  shippingAddress { firstName lastName phone addressLine1 addressLine2 postalCode city { name } district { name } country { code } }
  orderLineItems { id quantity finalPrice variant { name sku } }
  paymentMethods { type paymentGatewayName }
  orderPackages { id trackingInfo { trackingNumber trackingLink cargoCompany } }`

/** orderPackageStatus → stage (status = CREATED / CANCELLED / REFUNDED…). */
const PACKAGE: Record<string, OrderStage> = {
  UNFULFILLED: 'pending', READY_FOR_SHIPMENT: 'processing', PARTIALLY_FULFILLED: 'processing', FULFILLED: 'shipped',
  DELIVERED: 'delivered', PARTIALLY_DELIVERED: 'shipped', CANCELLED: 'cancelled', REFUNDED: 'refunded',
}

const ts = (v: unknown): string | undefined => {
  if (!v) return undefined
  const d = new Date(typeof v === 'number' || /^\d+$/.test(str(v)) ? Number(v) : str(v))
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString()
}

function mapCustomer(c: Obj | null | undefined, fallback: Obj = {}): NormalizedCustomer {
  const o = c || {}
  return {
    externalId: str(o.id),
    name: fullName(o.firstName ?? fallback.firstName, o.lastName ?? fallback.lastName),
    firstName: o.firstName || fallback.firstName || undefined,
    lastName: o.lastName || fallback.lastName || undefined,
    phone: normalizePhone(o.phone || fallback.phone, '90'),
    email: o.email || undefined,
    createdAt: ts(o.createdAt),
  }
}


export function mapOrder(o: Obj): NormalizedOrder {
  const status = str(o.status)
  const pkg = str(o.orderPackageStatus)
  const pay = str(o.orderPaymentStatus)
  const methods: Obj[] = o.paymentMethods || []
  const isCod = methods.some(m => /(CASH_ON_DELIVERY|cod|kap[ıi]da)/i.test(`${m.type} ${m.paymentGatewayName || ''}`))
  const stage: OrderStage = status === 'CANCELLED' ? 'cancelled' : status === 'REFUNDED' ? 'refunded'
    : PACKAGE[pkg] && pkg !== 'UNFULFILLED' ? PACKAGE[pkg]
    : pay === 'PAID' ? 'confirmed' : stageFromText(status) === 'unknown' ? 'pending' : stageFromText(status)
  const a = o.shippingAddress || {}
  const tr = (o.orderPackages || []).map((p: Obj) => p.trackingInfo).find((t: Obj) => t?.trackingNumber) || {}
  return {
    externalId: str(o.id),
    number: str(o.orderNumber || o.id),
    stage,
    providerStatus: [status, pkg, pay].filter(Boolean).join(' / '),
    paymentMethod: methods.map(m => str(m.type)).join(', '),
    isCod,
    paid: pay === 'PAID',
    total: { amount: num(o.totalFinalPrice), currency: str(o.currencyCode || 'TRY') },
    customer: mapCustomer(o.customer, a),
    shippingAddress: o.shippingAddress ? {
      name: fullName(a.firstName, a.lastName), phone: normalizePhone(a.phone, '90'), line1: a.addressLine1, line2: a.addressLine2 || undefined,
      city: a.city?.name, district: a.district?.name, postalCode: a.postalCode || undefined, country: a.country?.code || undefined,
    } : undefined,
    items: (o.orderLineItems || []).map((i: Obj) => ({
      externalId: str(i.id), sku: i.variant?.sku || undefined, name: str(i.variant?.name), quantity: num(i.quantity, 1),
      unitPrice: num(i.finalPrice), total: num(i.finalPrice) * num(i.quantity, 1),
    })),
    trackingNumber: tr.trackingNumber || undefined,
    trackingUrl: tr.trackingLink || undefined,
    carrier: tr.cargoCompany || undefined,
    createdAt: ts(o.createdAt),
    updatedAt: ts(o.updatedAt),
  }
}

function mapCart(c: Obj, store: string): NormalizedCart {
  return {
    externalId: str(c.id),
    customer: mapCustomer(c.customer),
    total: { amount: num(c.totalFinalPrice), currency: str(c.currencyCode || 'TRY') },
    items: (c.items || c.orderLineItems || []).map((i: Obj) => ({ name: str(i.variant?.name), quantity: num(i.quantity, 1), unitPrice: num(i.finalPrice) })),
    // verify: ikas cart payload has no checkout link field; this is the storefront cart recovery path
    checkoutUrl: c.checkoutUrl || (store && c.id ? `https://${store}.myikas.com/cart?id=${encodeURIComponent(str(c.id))}` : undefined),
    createdAt: ts(c.createdAt),
    updatedAt: ts(c.updatedAt),
  }
}

const LIMIT = 50

export const IKAS_WEBHOOK_SCOPES = [
  'store/order/created', 'store/order/updated', 'store/customer/created', 'store/customer/updated',
  'store/cart/updated', // verify: abandoned cart scope name
]

export const connector: StoreConnector = {
  async verify(ctx) {
    const d = await gql<Obj>(ctx, '{ getMerchant { id storeName email } }') // verify: getMerchant fields
    const m = d?.getMerchant || {}
    return { accountId: str(m.id || storeName(ctx)), accountName: str(m.storeName || storeName(ctx)) }
  },

  async listOrders(ctx, cursor, since) {
    const page = num(cursor, 1) || 1
    const d = await gql<Obj>(ctx, `query($pagination: PaginationInput, $updatedAt: DateFilterInput) {
      listOrder(pagination: $pagination, updatedAt: $updatedAt) { count hasNext page data { ${ORDER_FIELDS} } } }`,
    { pagination: { page, limit: LIMIT }, updatedAt: since ? { gte: Date.parse(since) } : undefined })
    const r = d?.listOrder || {}
    return { items: (r.data || []).map(mapOrder), next: r.hasNext ? String(page + 1) : null }
  },

  async listCustomers(ctx, cursor) {
    const page = num(cursor, 1) || 1
    const d = await gql<Obj>(ctx, `query($pagination: PaginationInput) {
      listCustomer(pagination: $pagination) { hasNext page data { id firstName lastName email phone createdAt } } }`,
    { pagination: { page, limit: LIMIT } })
    const r = d?.listCustomer || {}
    return { items: (r.data || []).map((c: Obj) => mapCustomer(c)), next: r.hasNext ? String(page + 1) : null }
  },

  async listProducts(ctx, cursor) {
    const page = num(cursor, 1) || 1
    const d = await gql<Obj>(ctx, `query($pagination: PaginationInput) {
      listProduct(pagination: $pagination) { hasNext page data { id name variants { sku prices { sellPrice currency } } } } }`,
    { pagination: { page, limit: LIMIT } })
    const r = d?.listProduct || {}
    return {
      items: (r.data || []).map((p: Obj) => {
        const v = p.variants?.[0] || {}
        return { externalId: str(p.id), name: str(p.name), sku: v.sku || undefined, price: { amount: num(v.prices?.[0]?.sellPrice), currency: str(v.prices?.[0]?.currency || 'TRY') } }
      }),
      next: r.hasNext ? String(page + 1) : null,
    }
  },

  async registerWebhooks(ctx, url) {
    await gql(ctx, `mutation($input: WebhookInput!) { saveWebhook(input: $input) { id scope endpoint } }`,
      { input: { scopes: IKAS_WEBHOOK_SCOPES, endpoint: url } }) // verify: WebhookInput shape
    return { registered: IKAS_WEBHOOK_SCOPES }
  },

  // verify: ikas documents a `signature` on deliveries for public apps; private-app webhooks
  // are authenticated by the secret token in WABEK's webhook URL (checked by the caller).
  verifyWebhook() {
    return true
  },

  parseWebhook(input, ctx): InboundEvent[] {
    const body = parseJson(input.rawBody)
    if (!body || typeof body !== 'object') return [{ kind: 'ignored', reason: 'invalid JSON' }]
    const scope = str(body.scope || body.type)
    // `data` is a JSON string in ikas deliveries.
    const data: Obj = typeof body.data === 'string' ? parseJson(body.data) || {} : body.data || {}
    let store = ''
    try { store = storeName(ctx) } catch { /* not needed for parsing */ }
    if (scope === 'store/order/created') return [{ kind: 'order.created', order: mapOrder(data) }]
    if (scope.startsWith('store/order/')) return [{ kind: 'order.updated', order: mapOrder(data) }]
    if (scope.startsWith('store/customer/')) return [{ kind: 'customer.upsert', customer: mapCustomer(data) }]
    if (scope.startsWith('store/cart/')) {
      if (data.status && str(data.status) !== 'ACTIVE') return [{ kind: 'ignored', reason: `cart ${data.status}` }]
      return [{ kind: 'cart.abandoned', cart: mapCart(data, store) }]
    }
    return [{ kind: 'ignored', reason: `scope ${scope || 'unknown'}` }]
  },

  async pushOrderStatus(ctx, orderId, stage, extra) {
    if (stage === 'confirmed') {
      // COD confirmed → order tag (no package status change yet).
      await gql(ctx, `mutation($input: AddOrderTagInput!) { addOrderTag(input: $input) { id } }`, // verify: addOrderTag mutation
        { input: { orderId, tags: ['wabek-cod-confirmed'] } })
      return
    }
    const PKG: Partial<Record<OrderStage, string>> = { processing: 'READY_FOR_SHIPMENT', shipped: 'FULFILLED', delivered: 'DELIVERED', cancelled: 'CANCELLED' }
    const status = PKG[stage]
    if (!status) throw new ConnectorError('unsupported_status', `ikas has no status for ${stage}`)
    const d = await gql<Obj>(ctx, `query($id: StringFilterInput) { listOrder(id: $id) { data { id orderPackages { id } } } }`, { id: { eq: orderId } })
    const packages = (d?.listOrder?.data?.[0]?.orderPackages || []).map((p: Obj) => ({
      packageId: p.id, status,
      trackingInfo: extra?.trackingNumber ? { trackingNumber: extra.trackingNumber, trackingLink: extra.trackingUrl, cargoCompany: extra.carrier } : undefined,
    }))
    if (!packages.length) throw new ConnectorError('not_found', 'ikas order has no packages')
    await gql(ctx, `mutation($input: UpdateOrderPackageStatusInput!) { updateOrderPackageStatus(input: $input) { id } }`, // verify: input shape
      { input: { orderId, packages } })
  },
}
