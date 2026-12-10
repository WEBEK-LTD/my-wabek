// Trendyol (Turkish marketplace) — Seller API with the seller's API key /
// secret (Trendyol Seller Center → Hesap Bilgilerim → Entegrasyon Bilgileri).
// Basic auth + a "<sellerId> - SelfIntegration" User-Agent. Orders are polled
// (shipment packages); there is no customer list.
//
// IMPORTANT: Trendyol does not share buyers' phone numbers and its seller
// rules forbid contacting buyers outside the platform, so orders arrive with
// phone '' and WABEK never messages Trendyol buyers. The connector is used
// for order import / reporting and status push-back only.
//
// Docs: https://developers.trendyol.com (Order integration, Product integration).
import type { ConnectorContext, NormalizedCustomer, NormalizedOrder, OrderStage, StoreConnector } from '../types'
import { ConnectorError } from '../types'
import { ensureOk, fullName, num, stageFromText, str } from '../util'

const BASE = 'https://apigw.trendyol.com/integration'

/* eslint-disable @typescript-eslint/no-explicit-any */
type Obj = Record<string, any>

function sellerId(ctx: ConnectorContext): string {
  const id = str(ctx.settings.seller_id).trim()
  if (!/^\d+$/.test(id)) throw new ConnectorError('invalid_settings', 'Invalid Trendyol seller id')
  return id
}

async function call<T = Obj>(ctx: ConnectorContext, path: string, init: { method?: string; query?: Obj; json?: unknown } = {}): Promise<T> {
  const id = sellerId(ctx)
  const auth = Buffer.from(`${ctx.credentials.api_key || ''}:${ctx.credentials.api_secret || ''}`).toString('base64')
  const r = await ctx.http<T>({
    url: `${BASE}${path.replace('{sellerId}', id)}`, method: init.method, query: init.query, json: init.json,
    headers: { Authorization: `Basic ${auth}`, 'User-Agent': `${id} - SelfIntegration` },
  })
  return ensureOk(r, `Trendyol ${path}`).data
}

/** Shipment package status → stage. */
const STATUS: Record<string, OrderStage> = {
  Awaiting: 'pending', Created: 'confirmed', Picking: 'processing', Invoiced: 'processing', Shipped: 'shipped',
  AtCollectionPoint: 'shipped', Delivered: 'delivered', UnDelivered: 'shipped', Cancelled: 'cancelled',
  UnSupplied: 'cancelled', Returned: 'refunded',
}

function mapCustomer(p: Obj): NormalizedCustomer {
  // Phone intentionally empty — see the header comment.
  return {
    externalId: str(p.customerId),
    name: fullName(p.customerFirstName, p.customerLastName),
    firstName: p.customerFirstName || undefined,
    lastName: p.customerLastName || undefined,
    phone: '',
    email: undefined, // Trendyol only exposes a masked relay address
  }
}

export function mapPackage(p: Obj): NormalizedOrder {
  const status = str(p.shipmentPackageStatus || p.status)
  const addr = p.shipmentAddress || {}
  return {
    externalId: str(p.id || p.shipmentPackageId),
    number: str(p.orderNumber),
    stage: STATUS[status] || stageFromText(status),
    providerStatus: status,
    paymentMethod: 'trendyol',
    isCod: false, // marketplace collects payment
    paid: status !== 'Awaiting',
    total: { amount: num(p.totalPrice ?? p.grossAmount), currency: str(p.currencyCode || 'TRY') },
    customer: mapCustomer(p),
    shippingAddress: { name: addr.fullName || undefined, line1: addr.address1 || undefined, city: addr.city || undefined, district: addr.district || undefined, country: addr.countryCode || 'TR' },
    items: (p.lines || []).map((l: Obj) => ({
      externalId: str(l.id), sku: l.merchantSku || l.sku || undefined, name: str(l.productName), quantity: num(l.quantity, 1),
      unitPrice: num(l.price), total: num(l.amount ?? num(l.price) * num(l.quantity, 1)),
    })),
    trackingNumber: p.cargoTrackingNumber ? str(p.cargoTrackingNumber) : undefined,
    trackingUrl: p.cargoTrackingLink || undefined,
    carrier: p.cargoProviderName || undefined,
    createdAt: p.orderDate ? new Date(num(p.orderDate)).toISOString() : undefined,
    updatedAt: p.lastModifiedDate ? new Date(num(p.lastModifiedDate)).toISOString() : undefined,
  }
}

const SIZE = 200

export const connector: StoreConnector = {
  async verify(ctx) {
    await call(ctx, '/order/sellers/{sellerId}/orders', { query: { page: 0, size: 1 } })
    return { accountId: sellerId(ctx), accountName: `Trendyol ${sellerId(ctx)}` }
  },

  async listOrders(ctx, cursor, since) {
    const page = num(cursor, 0)
    const d = await call<Obj>(ctx, '/order/sellers/{sellerId}/orders', { query: {
      page, size: SIZE, orderByField: 'PackageLastModifiedDate', orderByDirection: 'DESC',
      // Trendyol accepts at most a 2-week window per query (verify: window limit)
      startDate: since ? Date.parse(since) || undefined : undefined,
    } })
    const total = num(d.totalPages, 0)
    return { items: (d.content || []).map(mapPackage), next: page + 1 < total ? String(page + 1) : null }
  },

  // No customer endpoint: customers are derived from order packages (no phone).
  async listCustomers(ctx, cursor) {
    const p = await this.listOrders(ctx, cursor, null)
    const seen = new Set<string>()
    const items = p.items.map(o => o.customer).filter(c => c.externalId && !seen.has(c.externalId) && (seen.add(c.externalId), true))
    return { items, next: p.next }
  },

  async listProducts(ctx, cursor) {
    const page = num(cursor, 0)
    const d = await call<Obj>(ctx, '/product/sellers/{sellerId}/products', { query: { page, size: 100 } }) // verify: product path on apigw
    const total = num(d.totalPages, 0)
    return {
      items: (d.content || []).map((p: Obj) => ({
        externalId: str(p.id || p.barcode), name: str(p.title), sku: p.stockCode || p.barcode || undefined,
        price: { amount: num(p.salePrice), currency: 'TRY' }, stock: num(p.quantity),
        url: p.productUrl || undefined, imageUrl: p.images?.[0]?.url || undefined, active: p.approved && !p.archived,
      })),
      next: page + 1 < total ? String(page + 1) : null,
    }
  },

  parseWebhook() {
    return [{ kind: 'ignored', reason: 'Trendyol orders are polled' }]
  },

  async pushOrderStatus(ctx, packageId, stage, extra) {
    // Sellers may only move a package to Picking / Invoiced; shipping and delivery are
    // driven by Trendyol's carriers, cancellation goes through "UnSupplied" in Seller Center.
    if (stage !== 'confirmed' && stage !== 'processing') {
      throw new ConnectorError('unsupported_status', `Trendyol does not accept ${stage} from sellers`)
    }
    // verify: shipmentPackageIds filter on the orders endpoint
    const d = await call<Obj>(ctx, '/order/sellers/{sellerId}/orders', { query: { shipmentPackageIds: packageId } })
    const pkg = (d.content || [])[0]
    if (!pkg) throw new ConnectorError('not_found', 'Trendyol package not found')
    const invoiced = !!extra?.note && /^inv:/i.test(extra.note)
    await call(ctx, `/order/sellers/{sellerId}/shipment-packages/${encodeURIComponent(packageId)}`, {
      method: 'PUT',
      json: {
        lines: (pkg.lines || []).map((l: Obj) => ({ lineId: l.id, quantity: l.quantity })),
        params: invoiced ? { invoiceNumber: extra!.note!.slice(4).trim() } : {},
        status: invoiced ? 'Invoiced' : 'Picking',
      },
    })
  },
}
