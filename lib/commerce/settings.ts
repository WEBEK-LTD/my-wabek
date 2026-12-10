// Commerce settings (one row per account) with defaults. Server-side only.
import { supabaseAdmin } from '@/lib/supabase'
import { isCurrency, MANUAL_METHODS, NOTIFY_STATUSES, type CommerceLang, type ManualMethod } from './constants'
import { normLang, type StatusNotificationSetting } from './status'
import { toNumber } from './money'

export type DB = ReturnType<typeof supabaseAdmin>

export interface ManualMethodSetting { enabled?: boolean; instructions?: string }

export interface CommerceSettings {
  user_id: string
  store_name: string | null
  base_currency: string
  vat_rate: number
  prices_include_vat: boolean
  vat_number: string | null
  default_language: CommerceLang
  store_lat: number | null
  store_lng: number | null
  store_address: string | null
  low_stock_threshold: number
  fx_rates: Record<string, number>
  fx_updated_at: string | null
  status_notifications: Record<string, StatusNotificationSetting>
  manual_methods: Partial<Record<ManualMethod, ManualMethodSetting>>
  discount_approval_pct: number
  installment_reminder_days: number
  overdue_reminder_every_days: number
  meta_catalog_id: string | null
  woo_store_url: string | null
  woo_consumer_key: string | null
  /** Never sent to the browser: only whether one is stored. */
  woo_consumer_secret?: string | null
  last_sync: Record<string, unknown>
}

export function defaultSettings(userId: string): CommerceSettings {
  return {
    user_id: userId, store_name: null, base_currency: 'USD', vat_rate: 0, prices_include_vat: true, vat_number: null,
    default_language: 'ar', store_lat: null, store_lng: null, store_address: null, low_stock_threshold: 5,
    fx_rates: {}, fx_updated_at: null, status_notifications: {}, manual_methods: {}, discount_approval_pct: 0,
    installment_reminder_days: 2, overdue_reminder_every_days: 3, meta_catalog_id: null,
    woo_store_url: null, woo_consumer_key: null, woo_consumer_secret: null, last_sync: {},
  }
}

const obj = (v: unknown): Record<string, any> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, any>) : {})

export function normalizeSettings(userId: string, row: Record<string, unknown> | null | undefined): CommerceSettings {
  const d = defaultSettings(userId)
  if (!row) return d
  const rates: Record<string, number> = {}
  for (const [k, v] of Object.entries(obj(row.fx_rates))) {
    const n = toNumber(v, NaN)
    if (isCurrency(k) && n > 0) rates[k] = n
  }
  return {
    ...d,
    store_name: (row.store_name as string) || null,
    base_currency: isCurrency(row.base_currency) ? row.base_currency : d.base_currency,
    vat_rate: toNumber(row.vat_rate),
    prices_include_vat: row.prices_include_vat !== false,
    vat_number: (row.vat_number as string) || null,
    default_language: normLang(row.default_language || 'ar'),
    store_lat: row.store_lat === null || row.store_lat === undefined ? null : toNumber(row.store_lat),
    store_lng: row.store_lng === null || row.store_lng === undefined ? null : toNumber(row.store_lng),
    store_address: (row.store_address as string) || null,
    low_stock_threshold: Math.max(0, Math.floor(toNumber(row.low_stock_threshold, 5))),
    fx_rates: rates,
    fx_updated_at: (row.fx_updated_at as string) || null,
    status_notifications: obj(row.status_notifications),
    manual_methods: obj(row.manual_methods),
    discount_approval_pct: toNumber(row.discount_approval_pct),
    installment_reminder_days: Math.max(0, Math.floor(toNumber(row.installment_reminder_days, 2))),
    overdue_reminder_every_days: Math.max(1, Math.floor(toNumber(row.overdue_reminder_every_days, 3))),
    meta_catalog_id: (row.meta_catalog_id as string) || null,
    woo_store_url: (row.woo_store_url as string) || null,
    woo_consumer_key: (row.woo_consumer_key as string) || null,
    woo_consumer_secret: (row.woo_consumer_secret as string) || null,
    last_sync: obj(row.last_sync),
  }
}

/** Settings with defaults. Throws on database errors other than "not set yet". */
export async function getCommerceSettings(userId: string, db: DB = supabaseAdmin()): Promise<CommerceSettings> {
  const { data, error } = await db.from('commerce_settings').select('*').eq('user_id', userId).maybeSingle()
  if (error) throw new Error(error.message)
  return normalizeSettings(userId, data as Record<string, unknown> | null)
}

/** What the dashboard may see: secrets replaced by "is set" flags. */
export function publicSettings(s: CommerceSettings) {
  const { woo_consumer_secret, ...rest } = s
  return {
    ...rest,
    woo_consumer_secret_set: !!woo_consumer_secret,
    notify_statuses: NOTIFY_STATUSES,
    manual_method_ids: MANUAL_METHODS,
  }
}
