// Catalog sync from the store integrations that already exist in WABEK:
//   WooCommerce — the store's REST API (wc/v3) with the account's consumer
//                 key / secret (WooCommerce → Settings → Advanced → REST API, read access)
//   Wix         — Wix Stores of the site linked through the WABEK Wix app
// Products are upserted with external_source 'woocommerce' / 'wix'.
// Exchange rates: open.er-api.com (free, no key) — UNVERIFIED in production;
// rates can always be typed by hand in Commerce settings.
import { supabaseAdmin } from '@/lib/supabase'
import { safeFetch } from '@/lib/security'
import { createWixApiClient } from '@/lib/wix-api'
import { decryptSecret } from '@/lib/secret-box'
import { upsertProducts, type ProductInput, type UpsertResult } from './catalog'
import { mapWooProduct, mapWixProduct } from './mappers'
import { getCommerceSettings } from './settings'
import { CURRENCY_CODES, isCurrency } from './constants'

export const wooSecretAad = (userId: string) => `commerce_settings:${userId}:woo_consumer_secret`

export async function syncWooCommerce(userId: string, maxProducts: number): Promise<UpsertResult & { total: number }> {
  const db = supabaseAdmin()
  const s = await getCommerceSettings(userId, db)
  const secret = decryptSecret(s.woo_consumer_secret, wooSecretAad(userId))
  if (!s.woo_store_url || !s.woo_consumer_key || !secret) throw new Error('woo_not_configured')
  const base = s.woo_store_url.replace(/\/+$/, '')
  // Currency of the store (Settings → General); falls back to the account's base currency.
  const auth = 'Basic ' + Buffer.from(`${s.woo_consumer_key}:${secret}`).toString('base64')
  let currency = s.base_currency
  try {
    const r = await safeFetch(`${base}/wp-json/wc/v3/settings/general/woocommerce_currency`, { headers: { Authorization: auth, Accept: 'application/json' }, httpsOnly: true, timeoutMs: 10000 })
    const v = JSON.parse(r.body.toString('utf8') || '{}')?.value
    if (isCurrency(v)) currency = v
  } catch { /* keep base currency */ }

  const all: ProductInput[] = []
  for (let page = 1; page <= 50; page++) {
    const r = await safeFetch(`${base}/wp-json/wc/v3/products?per_page=100&page=${page}&status=publish`, {
      headers: { Authorization: auth, Accept: 'application/json' }, httpsOnly: true, timeoutMs: 20000, maxBytes: 20 * 1024 * 1024,
    })
    if (r.status === 401 || r.status === 403) throw new Error('woo_unauthorized')
    if (r.status >= 400) throw new Error(`woo_http_${r.status}`)
    const list = JSON.parse(r.body.toString('utf8') || '[]')
    if (!Array.isArray(list) || !list.length) break
    for (const p of list) if (p?.type !== 'grouped') all.push(mapWooProduct(p, currency))
    if (list.length < 100) break
  }
  const allowed = await capToLimit(userId, 'woocommerce', all, maxProducts)
  const res = await upsertProducts(userId, 'woocommerce', allowed, { baseCurrency: s.base_currency })
  await saveLastSync(userId, 'woocommerce', { ...res, total: all.length })
  return { ...res, total: all.length }
}

/**
 * Wix Stores (catalog v1: POST /stores/v1/products/query, 100 per page).
 * Sites on the newer Catalog v3 answer differently — UNVERIFIED there.
 */
export async function syncWix(userId: string, maxProducts: number): Promise<UpsertResult & { total: number }> {
  const db = supabaseAdmin()
  const s = await getCommerceSettings(userId, db)
  const { data: link } = await db.from('wix_user_links').select('wix_instance_id').eq('user_id', userId).limit(1).maybeSingle()
  if (!link?.wix_instance_id) throw new Error('wix_not_linked')
  const { data: install } = await db.from('wix_installations').select('*').eq('wix_instance_id', link.wix_instance_id).maybeSingle()
  const api = createWixApiClient({ instanceId: link.wix_instance_id, storedToken: install?.access_token, metaSiteId: install?.meta_site_id })
  if (!api.canCall()) throw new Error('wix_not_configured')
  const all: ProductInput[] = []
  for (let offset = 0; offset < 5000; offset += 100) {
    const r = await api.post('/stores/v1/products/query', { query: { paging: { limit: 100, offset } }, includeVariants: false }, { timeoutMs: 20000 })
    if (!r.ok) throw new Error(r.status === 403 || r.status === 401 ? 'wix_unauthorized' : `wix_http_${r.status}`)
    const list = (r.data?.products || []) as Record<string, any>[]
    for (const p of list) all.push(mapWixProduct(p, s.base_currency))
    if (list.length < 100) break
  }
  const allowed = await capToLimit(userId, 'wix', all, maxProducts)
  const res = await upsertProducts(userId, 'wix', allowed, { baseCurrency: s.base_currency })
  await saveLastSync(userId, 'wix', { ...res, total: all.length })
  return { ...res, total: all.length }
}

/** Keeps existing rows of the source and only as many new ones as the plan allows. */
async function capToLimit(userId: string, source: string, items: ProductInput[], maxProducts: number): Promise<ProductInput[]> {
  if (maxProducts < 0) return items
  const db = supabaseAdmin()
  const { count } = await db.from('commerce_products').select('id', { count: 'exact', head: true }).eq('user_id', userId)
  const { data: existing } = await db.from('commerce_products').select('external_id').eq('user_id', userId).eq('external_source', source).limit(10000)
  const have = new Set((existing || []).map(r => String(r.external_id)))
  let room = Math.max(0, maxProducts - (count || 0))
  return items.filter(p => have.has(String(p.external_id)) || room-- > 0)
}

async function saveLastSync(userId: string, source: string, result: Record<string, unknown>) {
  const db = supabaseAdmin()
  const s = await getCommerceSettings(userId, db)
  const last_sync = { ...s.last_sync, [source]: { at: new Date().toISOString(), created: result.created, updated: result.updated, skipped: Array.isArray(result.skipped) ? result.skipped.length : 0, total: result.total } }
  await db.from('commerce_settings').upsert({ user_id: userId, last_sync, updated_at: new Date().toISOString() }, { onConflict: 'user_id' })
}

/** Latest rates for the base currency: { EGP: 48.5, … } limited to supported currencies. */
export async function fetchExchangeRates(base: string): Promise<Record<string, number>> {
  if (!isCurrency(base)) throw new Error('invalid base')
  const r = await safeFetch(`https://open.er-api.com/v6/latest/${base}`, { httpsOnly: true, timeoutMs: 10000 })
  const data = JSON.parse(r.body.toString('utf8') || '{}')
  if (data?.result !== 'success' || !data?.rates) throw new Error('fx_unavailable')
  const out: Record<string, number> = {}
  for (const c of CURRENCY_CODES) {
    const v = Number(data.rates[c])
    if (c !== base && Number.isFinite(v) && v > 0) out[c] = v
  }
  return out
}
