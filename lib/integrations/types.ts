// Normalized shapes shared by every third-party connector (lib/integrations).
//
// Connectors translate their provider's payloads into these shapes; the rest
// of WABEK (notifications, contacts, the raw sync store, and — once
// lib/commerce lands — the catalog/orders tables) only ever sees these.
//
// Pure types: safe to import from the dashboard UI and from node scripts.

export type ConnectorCategory = 'store' | 'shipping' | 'accounting' | 'crm'

export type ProviderId =
  // stores (#64)
  | 'salla' | 'zid' | 'shopify' | 'trendyol' | 'ikas'
  // shipping carriers (#62)
  | 'aramex' | 'smsa' | 'bosta' | 'yurtici' | 'mng'
  // accounting (#65 / #66)
  | 'daftra' | 'qoyod' | 'xero' | 'quickbooks' | 'foodics'
  // CRM / ERP (#49) — Zoho CRM is also an import source (#48)
  | 'odoo' | 'zoho_crm'

export interface Money { amount: number; currency: string }

export interface NormalizedAddress {
  name?: string
  phone?: string
  line1?: string
  line2?: string
  city?: string
  district?: string
  region?: string
  postalCode?: string
  country?: string // ISO-3166 alpha-2 when known
}

export interface NormalizedCustomer {
  externalId: string
  name: string
  firstName?: string
  lastName?: string
  /** Digits only, international format (no +), '' when unknown. */
  phone: string
  email?: string
  tags?: string[]
  address?: NormalizedAddress
  createdAt?: string
  updatedAt?: string
}

/** Lifecycle WABEK reacts to. Provider statuses are mapped onto these. */
export type OrderStage =
  | 'pending'     // created, awaiting payment / confirmation
  | 'confirmed'   // paid or confirmed (COD confirmed)
  | 'processing'
  | 'shipped'
  | 'delivered'
  | 'cancelled'
  | 'refunded'
  | 'unknown'

export interface NormalizedOrderItem {
  externalId?: string
  sku?: string
  name: string
  quantity: number
  unitPrice?: number
  total?: number
}

export interface NormalizedOrder {
  externalId: string
  /** Human order number shown to the customer (e.g. "#1042"). */
  number: string
  stage: OrderStage
  /** The provider's own status text / slug, kept for display and push-back. */
  providerStatus?: string
  paymentMethod?: string
  isCod: boolean
  paid: boolean
  /** What the customer pays: discounts off, delivery and tax in. */
  total: Money
  /** Parts of the total, when the store tells them. */
  taxTotal?: number
  shippingTotal?: number
  /** false: item and delivery prices are without the tax. Unknown counts as included. */
  taxIncluded?: boolean
  customer: NormalizedCustomer
  shippingAddress?: NormalizedAddress
  items: NormalizedOrderItem[]
  trackingNumber?: string
  trackingUrl?: string
  carrier?: string
  /** Storefront link for the customer to view the order, when offered. */
  orderUrl?: string
  createdAt?: string
  updatedAt?: string
}

export interface NormalizedCart {
  externalId: string
  customer: NormalizedCustomer
  total: Money
  items: NormalizedOrderItem[]
  checkoutUrl?: string
  createdAt?: string
  updatedAt?: string
}

export interface NormalizedProduct {
  externalId: string
  name: string
  sku?: string
  price?: Money
  stock?: number | null
  url?: string
  imageUrl?: string
  active?: boolean
}

export interface NormalizedDeal {
  externalId: string
  title: string
  amount?: Money
  stage?: string
  won: boolean
  contact?: NormalizedCustomer
  closedAt?: string
}

// ── Shipping ──────────────────────────────────────────────────────────────
export type ShipmentStage =
  | 'created' | 'picked_up' | 'in_transit' | 'out_for_delivery'
  | 'delivered' | 'failed_attempt' | 'returned' | 'cancelled' | 'unknown'

export interface ShipmentRequest {
  reference: string // our order reference (order number)
  receiver: NormalizedAddress & { name: string; phone: string; email?: string }
  sender?: NormalizedAddress
  weightKg: number
  pieces: number
  description?: string
  codAmount?: number // 0 / undefined = prepaid
  currency?: string
  declaredValue?: number
}

export interface ShipmentResult {
  trackingNumber: string
  trackingUrl: string
  labelUrl?: string
  raw?: unknown
}

export interface TrackingEvent { at: string; stage: ShipmentStage; description: string; location?: string }

export interface TrackingResult {
  trackingNumber: string
  stage: ShipmentStage
  description: string
  events: TrackingEvent[]
  deliveredAt?: string
}

// ── Accounting ────────────────────────────────────────────────────────────
export interface InvoiceLine { description: string; quantity: number; unitPrice: number; sku?: string }

export interface InvoiceRequest {
  reference: string // order number / deal id
  customer: NormalizedCustomer
  /** The customer's id in the program, when an earlier invoice went to it. */
  customerId?: string
  currency: string
  issueDate: string // YYYY-MM-DD
  dueDate?: string
  lines: InvoiceLine[]
  /** The prices of the lines include the tax: the invoice must come out at their sum. Otherwise the program adds its tax. */
  taxIncluded?: boolean
  /** VAT rate in percent, when known. */
  taxRate?: number
  notes?: string
  /** Ask the provider to issue it through its e-invoicing channel (ZATCA / ETA / e-Fatura) when enabled there. */
  eInvoice?: boolean
}

export type InvoicePaymentStatus = 'draft' | 'unpaid' | 'partial' | 'paid' | 'void' | 'unknown'

export interface InvoiceResult {
  externalId: string
  /** The program's id of the customer it is made out to. */
  customerId?: string
  number?: string
  url?: string
  status: InvoicePaymentStatus
  /** What the program's invoice asks for, when it says so. */
  total?: number
  /** e-invoicing state reported by the provider (e.g. ZATCA "reported"/"cleared"), when it returns one. */
  eInvoiceStatus?: string
  raw?: unknown
}

// ── Connector runtime ─────────────────────────────────────────────────────

/** What the server hands a connector: decrypted credentials, settings, HTTP. */
export interface ConnectorContext {
  credentials: Record<string, string>
  settings: Record<string, unknown>
  /** fetch-compatible function (injected so tests can mock providers). */
  http: HttpClient
  /** Called when a connector refreshed its OAuth tokens — the caller persists them. */
  onCredentials?: (next: Record<string, string>) => Promise<void> | void
  /** The credentials as stored now: another run may have refreshed them meanwhile. */
  storedCredentials?: () => Promise<Record<string, string>>
  /** Platform OAuth app (env), for providers that refresh tokens. */
  oauthClient?: { clientId: string; clientSecret: string }
  /** Calling code for numbers written without one, when the record itself has no country. */
  countryCode?: string
  /** Platform-level values from env (e.g. SALLA_WEBHOOK_SECRET), keyed by env var name. */
  platform?: Record<string, string>
}

/**
 * OAuth 2 for providers connected through the platform's own app (Salla, Zid,
 * Xero, QuickBooks, Foodics, Zoho). Credentials returned are stored encrypted;
 * by convention they hold access_token, refresh_token and expires_at (ISO).
 */
export interface OAuthSpec {
  scopes: string[]
  authorizeUrl(p: { clientId: string; redirectUri: string; state: string; settings: Record<string, string> }): string
  exchangeCode(http: HttpClient, p: {
    clientId: string; clientSecret: string; redirectUri: string; code: string
    settings: Record<string, string>; query: Record<string, string>
  }): Promise<{ credentials: Record<string, string>; accountId?: string; accountName?: string; settings?: Record<string, string> }>
  refresh?(http: HttpClient, p: { clientId: string; clientSecret: string; credentials: Record<string, string>; settings: Record<string, string> }): Promise<Record<string, string>>
}

export interface HttpRequest {
  method?: string
  url: string
  headers?: Record<string, string>
  query?: Record<string, string | number | undefined | null>
  json?: unknown
  form?: Record<string, string>
  body?: string
  timeoutMs?: number
}

export interface HttpResponse<T = unknown> {
  status: number
  ok: boolean
  headers: Record<string, string>
  data: T
  text: string
}

export type HttpClient = <T = any>(req: HttpRequest) => Promise<HttpResponse<T>> // eslint-disable-line @typescript-eslint/no-explicit-any

export interface Page<T> { items: T[]; next?: string | null }

/** A webhook delivery turned into normalized events. */
export type InboundEvent =
  | { kind: 'order.created' | 'order.updated'; order: NormalizedOrder }
  /** News about an order WABEK has, without the order itself. */
  | { kind: 'order.stage'; orderId: string; stage: OrderStage; trackingNumber?: string; trackingUrl?: string; carrier?: string }
  | { kind: 'customer.upsert'; customer: NormalizedCustomer }
  | { kind: 'cart.abandoned'; cart: NormalizedCart }
  | { kind: 'shipment.update'; tracking: TrackingResult }
  | { kind: 'app.authorized'; credentials: Record<string, string>; externalAccountId?: string }
  | { kind: 'app.uninstalled' }
  | { kind: 'ignored'; reason: string }

export interface WebhookInput {
  headers: Record<string, string | string[] | undefined>
  rawBody: string
  query: Record<string, string | string[] | undefined>
}

export interface StoreConnector {
  /** `settings` are saved with the connection. */
  verify(ctx: ConnectorContext): Promise<{ accountId: string; accountName: string; settings?: Record<string, string> }>
  listOrders(ctx: ConnectorContext, cursor?: string | null, since?: string | null): Promise<Page<NormalizedOrder>>
  listCustomers(ctx: ConnectorContext, cursor?: string | null): Promise<Page<NormalizedCustomer>>
  listProducts?(ctx: ConnectorContext, cursor?: string | null): Promise<Page<NormalizedProduct>>
  /** Register WABEK's webhook URL with the store where its API allows it. */
  registerWebhooks?(ctx: ConnectorContext, url: string): Promise<{ registered: string[] }>
  /** Verify a webhook's signature. `secret` = the per-connection or platform secret. */
  verifyWebhook?(input: WebhookInput, ctx: ConnectorContext): boolean
  parseWebhook(input: WebhookInput, ctx: ConnectorContext): InboundEvent[]
  /** Push an order status back to the store (COD confirmed / cancelled, shipped with tracking…). */
  pushOrderStatus?(ctx: ConnectorContext, orderId: string, stage: OrderStage, extra?: { trackingNumber?: string; trackingUrl?: string; carrier?: string; note?: string }): Promise<void>
}

export interface ShippingConnector {
  verify(ctx: ConnectorContext): Promise<{ accountId: string; accountName: string }>
  createShipment?(ctx: ConnectorContext, req: ShipmentRequest): Promise<ShipmentResult>
  /** A number the carrier does not know comes back as `unknown`; after `until` the rest is left out. */
  track(ctx: ConnectorContext, trackingNumbers: string[], until?: number): Promise<TrackingResult[]>
  trackingUrl(trackingNumber: string): string
  parseWebhook?(input: WebhookInput, ctx: ConnectorContext): InboundEvent[]
}

export interface AccountingConnector {
  verify(ctx: ConnectorContext): Promise<{ accountId: string; accountName: string }>
  /** Finds the program's customer or creates it. `known`: its id there, when an earlier invoice went to it. */
  upsertCustomer(ctx: ConnectorContext, c: NormalizedCustomer, known?: string): Promise<{ externalId: string }>
  listCustomers?(ctx: ConnectorContext, cursor?: string | null): Promise<Page<NormalizedCustomer>>
  createInvoice?(ctx: ConnectorContext, inv: InvoiceRequest): Promise<InvoiceResult>
  getInvoice?(ctx: ConnectorContext, externalId: string): Promise<InvoiceResult>
  /** POS-type providers (Foodics) expose orders instead of invoices. */
  listOrders?(ctx: ConnectorContext, cursor?: string | null, since?: string | null): Promise<Page<NormalizedOrder>>
}

export interface CrmConnector {
  verify(ctx: ConnectorContext): Promise<{ accountId: string; accountName: string }>
  listContacts(ctx: ConnectorContext, cursor?: string | null, since?: string | null): Promise<Page<NormalizedCustomer>>
  /**
   * Finds the CRM's record (by `externalId`, else phone, else email) or creates it. An
   * existing record only gets what it lacks; `newEmail`: the email was changed in WABEK.
   */
  upsertContact(ctx: ConnectorContext, c: NormalizedCustomer, opts?: { newEmail?: boolean }): Promise<{ externalId: string }>
  /** Won deal → sale order / invoice in the CRM/ERP. */
  createSaleOrder?(ctx: ConnectorContext, deal: NormalizedDeal, lines: InvoiceLine[]): Promise<{ externalId: string; number?: string }>
  listWonDeals?(ctx: ConnectorContext, since?: string | null): Promise<NormalizedDeal[]>
}

export type AnyConnector = StoreConnector | ShippingConnector | AccountingConnector | CrmConnector

/** Error with a stable code the API/UI can translate. */
export class ConnectorError extends Error {
  code: string
  status?: number
  detail?: unknown
  constructor(code: string, message: string, status?: number, detail?: unknown) {
    super(message)
    this.code = code
    this.status = status
    this.detail = detail
  }
}
