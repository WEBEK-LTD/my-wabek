// Commerce constants shared by the server, the dashboard and the public API.
// No imports: safe in the browser and in node --test.

export const ORDER_STATUSES = ['new', 'confirmed', 'paid', 'shipped', 'delivered', 'cancelled', 'returned'] as const
export type OrderStatus = (typeof ORDER_STATUSES)[number]

export const PAYMENT_STATUSES = ['unpaid', 'pending', 'partially_paid', 'paid', 'refunded', 'failed'] as const
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number]

/** Statuses a customer can be told about on WhatsApp (all but "new", which gets the order summary). */
export const NOTIFY_STATUSES: readonly OrderStatus[] = ['confirmed', 'paid', 'shipped', 'delivered', 'cancelled', 'returned']

export const LANGS = ['en', 'ar', 'fr', 'tr'] as const
export type CommerceLang = (typeof LANGS)[number]

/** ISO 4217 currencies offered in the UI, with their minor-unit digits. */
export const CURRENCIES: Record<string, number> = {
  USD: 2, EUR: 2, GBP: 2, EGP: 2, SAR: 2, AED: 2, TRY: 2, QAR: 2, KWD: 3, BHD: 3, OMR: 3, JOD: 3, MAD: 2, DZD: 2, TND: 3, IQD: 0, LBP: 0,
}
export const CURRENCY_CODES = Object.keys(CURRENCIES)

export const isCurrency = (v: unknown): v is string => typeof v === 'string' && v in CURRENCIES

/** Where a product / order came from. Connectors use their own name (salla, zid, shopify …). */
export const KNOWN_SOURCES = ['manual', 'chat', 'api', 'woocommerce', 'wix', 'salla', 'zid', 'shopify', 'trendyol', 'ikas'] as const
export const SOURCE_RE = /^[a-z][a-z0-9_-]{1,31}$/

// ── Payment providers ────────────────────────────────────────────────────────
// `verified`: the request format was checked against the provider's public
// documentation AND exercised against the live API. Only Stripe is: the others
// follow their documentation and still need a real merchant key to verify.
export const PAYMENT_PROVIDERS = ['stripe', 'paymob', 'iyzico', 'fawry', 'moyasar', 'tabby', 'tamara'] as const
export type PaymentProvider = (typeof PAYMENT_PROVIDERS)[number]

export const PAYMENT_METHODS = [
  'card', 'fawry', 'mada', 'stc_pay', 'apple_pay', 'tabby', 'tamara',
  'instapay', 'vodafone_cash', 'bank', 'cash_on_delivery', 'cash',
] as const
export type PaymentMethod = (typeof PAYMENT_METHODS)[number]

/** Methods paid by hand (receipt / reference matching), configured in settings.manual_methods. */
export const MANUAL_METHODS = ['instapay', 'vodafone_cash', 'bank', 'cash_on_delivery'] as const
export type ManualMethod = (typeof MANUAL_METHODS)[number]

export interface ProviderInfo {
  id: PaymentProvider
  methods: PaymentMethod[]
  /** Currencies the provider accepts for a payment link (empty = any). */
  currencies: string[]
  /** Secret fields (encrypted, write-only) and plain config fields the settings form asks for. */
  secretFields: string[]
  configFields: string[]
  verified: boolean
  docs: string
}

export const PROVIDERS: Record<PaymentProvider, ProviderInfo> = {
  stripe: {
    id: 'stripe', methods: ['card', 'apple_pay'], currencies: [],
    secretFields: ['secret_key', 'webhook_secret'], configFields: [], verified: true,
    docs: 'https://docs.stripe.com/api/checkout/sessions/create',
  },
  paymob: {
    id: 'paymob', methods: ['card'], currencies: ['EGP', 'SAR', 'AED', 'OMR', 'PKR'],
    secretFields: ['secret_key', 'hmac_secret'], configFields: ['public_key', 'integration_ids', 'region'], verified: false,
    docs: 'https://developers.paymob.com/egypt/api-reference/intention-api',
  },
  iyzico: {
    id: 'iyzico', methods: ['card'], currencies: ['TRY', 'USD', 'EUR', 'GBP'],
    secretFields: ['api_key', 'secret_key'], configFields: [], verified: false,
    docs: 'https://docs.iyzico.com/en/products/payment-link',
  },
  fawry: {
    id: 'fawry', methods: ['fawry'], currencies: ['EGP'],
    secretFields: ['security_key'], configFields: ['merchant_code'], verified: false,
    docs: 'https://developer.fawrystaging.com/docs/server-apis/create-payment/pay-at-fawry',
  },
  moyasar: {
    id: 'moyasar', methods: ['mada', 'stc_pay', 'card', 'apple_pay'], currencies: ['SAR', 'USD', 'EUR', 'AED', 'KWD', 'QAR', 'BHD', 'OMR'],
    secretFields: ['secret_key', 'webhook_secret'], configFields: [], verified: false,
    docs: 'https://docs.moyasar.com/api/invoices/01-create-invoice',
  },
  tabby: {
    id: 'tabby', methods: ['tabby'], currencies: ['SAR', 'AED', 'KWD'],
    secretFields: ['secret_key'], configFields: ['merchant_code'], verified: false,
    docs: 'https://docs.tabby.ai/api-reference/checkout/create-a-session',
  },
  tamara: {
    id: 'tamara', methods: ['tamara'], currencies: ['SAR', 'AED', 'KWD', 'BHD', 'QAR', 'OMR'],
    secretFields: ['api_token', 'notification_token'], configFields: [], verified: false,
    docs: 'https://docs.tamara.co/reference/createcheckoutsession',
  },
}

export function isPaymentProvider(v: unknown): v is PaymentProvider {
  return typeof v === 'string' && (PAYMENT_PROVIDERS as readonly string[]).includes(v)
}

// ── Delivery zones ───────────────────────────────────────────────────────────
export const ZONE_KINDS = ['radius', 'polygon', 'city'] as const
export type ZoneKind = (typeof ZONE_KINDS)[number]

// ── Recurring orders ─────────────────────────────────────────────────────────
export const INTERVAL_UNITS = ['day', 'week', 'month'] as const
export type IntervalUnit = (typeof INTERVAL_UNITS)[number]

// ── Price lists ──────────────────────────────────────────────────────────────
export const CUSTOMER_TYPES = ['retail', 'wholesale', 'vip'] as const
