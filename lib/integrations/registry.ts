// Catalogue of the third-party connectors (stores, carriers, accounting,
// CRM/ERP). Pure data — imported by the API (validation, plan gating) and by
// the dashboard (cards, connect forms). Labels are translation keys resolved
// in locales/dashboard/crm-integrations/*.ts.
import type { ConnectorCategory, ProviderId } from './types'

export type PlanFeature =
  | 'allow_store_connectors'
  | 'allow_shipping_connectors'
  | 'allow_accounting_connectors'
  | 'allow_crm_connectors'
  | 'allow_einvoicing'
  | 'allow_contact_import'

export const CATEGORY_FEATURE: Record<ConnectorCategory, PlanFeature> = {
  store: 'allow_store_connectors',
  shipping: 'allow_shipping_connectors',
  accounting: 'allow_accounting_connectors',
  crm: 'allow_crm_connectors',
}

/** Lowest plan that includes the category (for "Upgrade to …" copy). */
export const CATEGORY_MIN_PLAN: Record<ConnectorCategory, 'pro' | 'business'> = {
  store: 'pro', shipping: 'pro', accounting: 'business', crm: 'business',
}

export type FieldType = 'text' | 'password' | 'url' | 'select' | 'checkbox'

export interface CredentialField {
  key: string
  type: FieldType
  required?: boolean
  /** Not a secret — stored in settings and shown back to the owner. */
  public?: boolean
  placeholder?: string
  options?: { value: string; label: string }[]
  /** Translation key for help text under the field (optional). */
  helpKey?: string
}

export type Capability =
  | 'oauth' | 'api_key'
  | 'order_webhooks' | 'customer_webhooks' | 'abandoned_cart' | 'initial_import' | 'status_pushback' | 'cod_confirmation'
  | 'create_awb' | 'tracking_poll' | 'tracking_webhook'
  | 'customer_sync' | 'invoice_from_order' | 'invoice_from_deal' | 'payment_status' | 'einvoice'
  | 'contact_sync_two_way' | 'sale_order_from_deal' | 'contact_import'
  | 'orders_import'

export interface ProviderDef {
  id: ProviderId
  category: ConnectorCategory
  name: string
  /** File in public/brand/integrations (official logo) — null: wordmark tile. */
  logo: string | null
  /** Brand colour for the wordmark tile when there is no logo file. */
  color: string
  /** Countries where the provider mainly operates (ISO alpha-2). */
  regions: string[]
  auth: 'oauth' | 'credentials'
  /** Env vars the platform needs for OAuth (checked server-side; never sent to the browser). */
  oauthEnv?: string[]
  fields: CredentialField[]
  capabilities: Capability[]
  /** How webhooks reach WABEK: registered by API, pasted by the merchant, or none (polling). */
  webhooks: 'auto' | 'manual' | 'none'
  /** e-invoicing paths available through this provider (#66). */
  einvoice?: Array<'zatca' | 'eta' | 'efatura'>
  docs: string
}

const DOCS = '/docs/integrations/connectors'

export const PROVIDERS: ProviderDef[] = [
  // ── Stores (#64) ──────────────────────────────────────────────────────
  {
    id: 'salla', category: 'store', name: 'Salla', logo: 'salla', color: '#004956', regions: ['SA'],
    auth: 'oauth', oauthEnv: ['SALLA_CLIENT_ID', 'SALLA_CLIENT_SECRET'],
    fields: [],
    capabilities: ['oauth', 'order_webhooks', 'customer_webhooks', 'abandoned_cart', 'initial_import', 'status_pushback', 'cod_confirmation'],
    webhooks: 'auto', docs: `${DOCS}#salla`,
  },
  {
    id: 'zid', category: 'store', name: 'Zid', logo: null, color: '#5B2D90', regions: ['SA'],
    auth: 'oauth', oauthEnv: ['ZID_CLIENT_ID', 'ZID_CLIENT_SECRET'],
    fields: [],
    capabilities: ['oauth', 'order_webhooks', 'customer_webhooks', 'abandoned_cart', 'initial_import', 'status_pushback', 'cod_confirmation'],
    webhooks: 'auto', docs: `${DOCS}#zid`,
  },
  {
    id: 'shopify', category: 'store', name: 'Shopify', logo: 'shopify', color: '#7AB55C', regions: [],
    auth: 'credentials',
    fields: [
      { key: 'shop_domain', type: 'text', required: true, public: true, placeholder: 'your-store.myshopify.com', helpKey: 'help_shopify_domain' },
      { key: 'access_token', type: 'password', required: true, placeholder: 'shpat_…', helpKey: 'help_shopify_token' },
      { key: 'api_secret', type: 'password', required: true, helpKey: 'help_shopify_secret' },
    ],
    capabilities: ['api_key', 'order_webhooks', 'customer_webhooks', 'abandoned_cart', 'initial_import', 'status_pushback', 'cod_confirmation'],
    webhooks: 'auto', docs: `${DOCS}#shopify`,
  },
  {
    id: 'trendyol', category: 'store', name: 'Trendyol', logo: null, color: '#F27A1A', regions: ['TR'],
    auth: 'credentials',
    fields: [
      { key: 'seller_id', type: 'text', required: true, public: true, placeholder: '123456' },
      { key: 'api_key', type: 'text', required: true },
      { key: 'api_secret', type: 'password', required: true },
    ],
    capabilities: ['api_key', 'orders_import', 'initial_import', 'status_pushback'],
    webhooks: 'none', docs: `${DOCS}#trendyol`,
  },
  {
    id: 'ikas', category: 'store', name: 'ikas', logo: null, color: '#3F2ADB', regions: ['TR'],
    auth: 'credentials',
    fields: [
      { key: 'store_name', type: 'text', required: true, public: true, placeholder: 'mystore', helpKey: 'help_ikas_store' },
      { key: 'client_id', type: 'text', required: true },
      { key: 'client_secret', type: 'password', required: true },
    ],
    capabilities: ['api_key', 'order_webhooks', 'customer_webhooks', 'abandoned_cart', 'initial_import', 'status_pushback', 'cod_confirmation'],
    webhooks: 'auto', docs: `${DOCS}#ikas`,
  },
  // ── Shipping carriers (#62) ───────────────────────────────────────────
  {
    id: 'aramex', category: 'shipping', name: 'Aramex', logo: null, color: '#E1251B', regions: ['SA', 'AE', 'EG', 'JO', 'KW', 'BH', 'QA', 'OM'],
    auth: 'credentials',
    fields: [
      { key: 'username', type: 'text', required: true, public: true },
      { key: 'password', type: 'password', required: true },
      { key: 'account_number', type: 'text', required: true, public: true },
      { key: 'account_pin', type: 'password', required: true },
      { key: 'account_entity', type: 'text', required: true, public: true, placeholder: 'RUH' },
      { key: 'account_country', type: 'text', required: true, public: true, placeholder: 'SA' },
    ],
    capabilities: ['api_key', 'create_awb', 'tracking_poll'],
    webhooks: 'none', docs: `${DOCS}#aramex`,
  },
  {
    id: 'smsa', category: 'shipping', name: 'SMSA Express', logo: null, color: '#4B2E83', regions: ['SA', 'AE', 'EG'],
    auth: 'credentials',
    fields: [
      { key: 'api_key', type: 'password', required: true },
      { key: 'environment', type: 'select', public: true, options: [{ value: 'live', label: 'Live' }, { value: 'sandbox', label: 'Sandbox' }] },
    ],
    capabilities: ['api_key', 'create_awb', 'tracking_poll'],
    webhooks: 'none', docs: `${DOCS}#smsa`,
  },
  {
    id: 'bosta', category: 'shipping', name: 'Bosta', logo: null, color: '#E30613', regions: ['EG', 'SA'],
    auth: 'credentials',
    fields: [
      { key: 'api_key', type: 'password', required: true },
      { key: 'pickup_city', type: 'text', public: true, placeholder: 'Cairo', helpKey: 'help_bosta_city' },
    ],
    capabilities: ['api_key', 'create_awb', 'tracking_poll', 'tracking_webhook'],
    webhooks: 'auto', docs: `${DOCS}#bosta`,
  },
  {
    id: 'yurtici', category: 'shipping', name: 'Yurtiçi Kargo', logo: null, color: '#FFD100', regions: ['TR'],
    auth: 'credentials',
    fields: [
      { key: 'username', type: 'text', required: true, public: true },
      { key: 'password', type: 'password', required: true },
      { key: 'environment', type: 'select', public: true, options: [{ value: 'live', label: 'Live' }, { value: 'test', label: 'Test' }] },
    ],
    capabilities: ['api_key', 'create_awb', 'tracking_poll'],
    webhooks: 'none', docs: `${DOCS}#yurtici`,
  },
  {
    id: 'mng', category: 'shipping', name: 'MNG Kargo', logo: null, color: '#E2001A', regions: ['TR'],
    auth: 'credentials',
    fields: [
      { key: 'client_id', type: 'text', required: true, public: true, helpKey: 'help_mng_client' },
      { key: 'client_secret', type: 'password', required: true },
      { key: 'customer_number', type: 'text', required: true, public: true },
      { key: 'password', type: 'password', required: true },
    ],
    capabilities: ['api_key', 'create_awb', 'tracking_poll'],
    webhooks: 'none', docs: `${DOCS}#mng`,
  },
  // ── Accounting (#65, e-invoicing #66) ─────────────────────────────────
  {
    id: 'daftra', category: 'accounting', name: 'Daftra', logo: null, color: '#1C7ED6', regions: ['SA', 'EG', 'AE'],
    auth: 'credentials',
    fields: [
      { key: 'subdomain', type: 'text', required: true, public: true, placeholder: 'mycompany', helpKey: 'help_daftra_subdomain' },
      { key: 'api_key', type: 'password', required: true },
    ],
    capabilities: ['api_key', 'customer_sync', 'invoice_from_order', 'invoice_from_deal', 'payment_status', 'einvoice'],
    webhooks: 'none', einvoice: ['zatca', 'eta'], docs: `${DOCS}#daftra`,
  },
  {
    id: 'qoyod', category: 'accounting', name: 'Qoyod', logo: null, color: '#00A79D', regions: ['SA'],
    auth: 'credentials',
    fields: [{ key: 'api_key', type: 'password', required: true }],
    capabilities: ['api_key', 'customer_sync', 'invoice_from_order', 'invoice_from_deal', 'payment_status', 'einvoice'],
    webhooks: 'none', einvoice: ['zatca'], docs: `${DOCS}#qoyod`,
  },
  {
    id: 'xero', category: 'accounting', name: 'Xero', logo: 'xero', color: '#13B5EA', regions: [],
    auth: 'oauth', oauthEnv: ['XERO_CLIENT_ID', 'XERO_CLIENT_SECRET'],
    fields: [],
    capabilities: ['oauth', 'customer_sync', 'invoice_from_order', 'invoice_from_deal', 'payment_status'],
    webhooks: 'none', docs: `${DOCS}#xero`,
  },
  {
    id: 'quickbooks', category: 'accounting', name: 'QuickBooks', logo: 'quickbooks', color: '#2CA01C', regions: [],
    auth: 'oauth', oauthEnv: ['QUICKBOOKS_CLIENT_ID', 'QUICKBOOKS_CLIENT_SECRET'],
    fields: [],
    capabilities: ['oauth', 'customer_sync', 'invoice_from_order', 'invoice_from_deal', 'payment_status'],
    webhooks: 'none', docs: `${DOCS}#quickbooks`,
  },
  {
    id: 'foodics', category: 'accounting', name: 'Foodics', logo: null, color: '#6A3CD8', regions: ['SA', 'AE', 'EG', 'KW', 'JO'],
    auth: 'oauth', oauthEnv: ['FOODICS_CLIENT_ID', 'FOODICS_CLIENT_SECRET'],
    fields: [],
    capabilities: ['oauth', 'customer_sync', 'orders_import'],
    webhooks: 'none', docs: `${DOCS}#foodics`,
  },
  // ── CRM / ERP (#49) ───────────────────────────────────────────────────
  {
    id: 'odoo', category: 'crm', name: 'Odoo', logo: 'odoo', color: '#714B67', regions: [],
    auth: 'credentials',
    fields: [
      { key: 'url', type: 'url', required: true, public: true, placeholder: 'https://mycompany.odoo.com' },
      { key: 'database', type: 'text', required: true, public: true },
      { key: 'username', type: 'text', required: true, public: true, placeholder: 'admin@mycompany.com' },
      { key: 'api_key', type: 'password', required: true, helpKey: 'help_odoo_key' },
    ],
    capabilities: ['api_key', 'contact_sync_two_way', 'sale_order_from_deal', 'invoice_from_deal', 'einvoice'],
    webhooks: 'none', einvoice: ['zatca', 'eta', 'efatura'], docs: `${DOCS}#odoo`,
  },
  {
    id: 'zoho_crm', category: 'crm', name: 'Zoho CRM', logo: 'zoho', color: '#E42527', regions: [],
    auth: 'oauth', oauthEnv: ['ZOHO_CLIENT_ID', 'ZOHO_CLIENT_SECRET'],
    fields: [
      { key: 'dc', type: 'select', public: true, options: [
        { value: 'com', label: 'zoho.com (US)' }, { value: 'eu', label: 'zoho.eu (EU)' }, { value: 'in', label: 'zoho.in (India)' },
        { value: 'com.au', label: 'zoho.com.au (Australia)' }, { value: 'sa', label: 'zoho.sa (Saudi Arabia)' }, { value: 'ae', label: 'zoho.ae (UAE)' },
      ] },
    ],
    capabilities: ['oauth', 'contact_sync_two_way', 'sale_order_from_deal', 'contact_import'],
    webhooks: 'none', docs: `${DOCS}#zoho`,
  },
]

/**
 * Optional per-provider settings shown under "Advanced" on the connection
 * page (stored in settings.advanced, merged into ctx.settings at runtime).
 */
const SENDER: CredentialField[] = [
  { key: 'sender_name', type: 'text' }, { key: 'sender_phone', type: 'text' }, { key: 'sender_address', type: 'text' },
  { key: 'sender_city', type: 'text' }, { key: 'sender_country', type: 'text', placeholder: 'SA' },
]

export const ADVANCED_SETTINGS: Partial<Record<ProviderId, CredentialField[]>> = {
  // Bosta, Yurtiçi and MNG send from the address in the merchant's own account there.
  aramex: SENDER, smsa: SENDER,
  qoyod: [
    { key: 'product_id', type: 'text' }, { key: 'inventory_id', type: 'text' }, { key: 'tax_percent', type: 'text', placeholder: '15' },
    { key: 'approve_invoices', type: 'checkbox' },
  ],
  xero: [{ key: 'account_code', type: 'text', placeholder: '200' }],
  quickbooks: [
    { key: 'item_id', type: 'text', placeholder: '1' },
    { key: 'environment', type: 'select', options: [{ value: 'production', label: 'Production' }, { value: 'sandbox', label: 'Sandbox' }] },
  ],
  foodics: [{ key: 'currency', type: 'text', placeholder: 'SAR' }],
  odoo: [
    { key: 'product_id', type: 'text' },
    { key: 'deal_target', type: 'select', options: [{ value: 'sale_order', label: 'Sale order' }, { value: 'invoice', label: 'Invoice' }] },
  ],
  zoho_crm: [{ key: 'product_id', type: 'text' }],
}

export const PROVIDER_IDS = PROVIDERS.map(p => p.id)

export function getProvider(id: unknown): ProviderDef | undefined {
  return PROVIDERS.find(p => p.id === id)
}

export const CATEGORIES: ConnectorCategory[] = ['store', 'shipping', 'accounting', 'crm']

/** Keys of `fields` that are secrets (encrypted at rest, never sent back to the browser). */
export function secretFieldKeys(p: ProviderDef): string[] {
  return p.fields.filter(f => !f.public).map(f => f.key)
}

/** Validate a connect form: returns the missing required field keys. */
export function missingFields(p: ProviderDef, values: Record<string, unknown>): string[] {
  return p.fields.filter(f => f.required && !String(values[f.key] ?? '').trim()).map(f => f.key)
}
