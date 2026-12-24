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

/** What one call imported so far. `next`: call again with it for the rest (null = the catalog is complete). */
export interface SyncStep extends UpsertResult { total: number; next: number | null }

/** A call stops after the page that passes this, so it ends well inside the endpoint's 26 s. */
const STEP_MS = 8_000
const PAGE = 100
const MAX_PAGES = 500

/** Imports page after page from `first` until the time is up, each page saved before the next is asked for. */
async function importPages(userId: string, source: 'woocommerce' | 'wix', first: number, maxProducts: number, baseCurrency: string,
  load: (page: number) => Promise<{ items: ProductInput[]; more: boolean }>): Promise<SyncStep> {
  const db = supabaseAdmin()
  const stopAt = Date.now() + STEP_MS
  const out: SyncStep = { created: 0, updated: 0, skipped: [], total: 0, next: first }
  while (out.next && Date.now() < stopAt) {
    const { items, more } = await load(out.next)
    let room: number | undefined
    if (maxProducts >= 0) {
      const { count, error } = await db.from('commerce_products').select('id', { count: 'exact', head: true }).eq('user_id', userId)
      if (error) throw error
      room = Math.max(0, maxProducts - (count || 0))
    }
    const r = await upsertProducts(userId, source, items, { baseCurrency, room })
    out.created += r.created; out.updated += r.updated; out.skipped.push(...r.skipped); out.total += items.length
    out.next = more && out.next < MAX_PAGES ? out.next + 1 : null
  }
  await saveLastSync(userId, source, out, first > 1)
  return out
}

const jsonBody = (body: Buffer) => { try { return JSON.parse(body.toString('utf8')) } catch { return null } }

export async function syncWooCommerce(userId: string, maxProducts: number, page = 1): Promise<SyncStep> {
  const s = await getCommerceSettings(userId)
  const secret = decryptSecret(s.woo_consumer_secret, wooSecretAad(userId))
  if (!s.woo_store_url || !s.woo_consumer_key || !secret) throw new Error('woo_not_configured')
  const base = s.woo_store_url.replace(/\/+$/, '')
  // Currency of the store (Settings → General); falls back to the account's base currency.
  const auth = 'Basic ' + Buffer.from(`${s.woo_consumer_key}:${secret}`).toString('base64')
  let currency = s.base_currency
  try {
    const r = await safeFetch(`${base}/wp-json/wc/v3/settings/general/woocommerce_currency`, { headers: { Authorization: auth, Accept: 'application/json' }, httpsOnly: true, timeoutMs: 4000 })
    const v = JSON.parse(r.body.toString('utf8') || '{}')?.value
    if (isCurrency(v)) currency = v
  } catch { /* keep base currency */ }

  return importPages(userId, 'woocommerce', page, maxProducts, s.base_currency, async n => {
    // Oldest first: a product added meanwhile does not move the others to another page.
    const r = await safeFetch(`${base}/wp-json/wc/v3/products?per_page=${PAGE}&page=${n}&status=publish&orderby=id&order=asc`, {
      headers: { Authorization: auth, Accept: 'application/json' }, httpsOnly: true, timeoutMs: 12000, maxBytes: 20 * 1024 * 1024,
    })
    if (r.status === 401 || r.status === 403) throw new Error('woo_unauthorized')
    if (r.status >= 400) throw new Error(`woo_http_${r.status}`)
    // A "coming soon" page, a security plugin or a wrong address answers with a web page.
    const list = jsonBody(r.body)
    if (!Array.isArray(list)) throw new Error('woo_http_200')
    return { items: list.filter(p => p?.type !== 'grouped').map(p => mapWooProduct(p, currency)), more: list.length === PAGE }
  })
}

/**
 * Wix Stores (catalog v1: POST /stores/v1/products/query, 100 per page).
 * Sites on the newer Catalog v3 answer differently — UNVERIFIED there.
 */
export async function syncWix(userId: string, maxProducts: number, page = 1): Promise<SyncStep> {
  const db = supabaseAdmin()
  const s = await getCommerceSettings(userId, db)
  const { data: link } = await db.from('wix_user_links').select('wix_instance_id').eq('user_id', userId).limit(1).maybeSingle()
  if (!link?.wix_instance_id) throw new Error('wix_not_linked')
  const { data: install } = await db.from('wix_installations').select('*').eq('wix_instance_id', link.wix_instance_id).maybeSingle()
  const api = createWixApiClient({ instanceId: link.wix_instance_id, storedToken: install?.access_token, metaSiteId: install?.meta_site_id })
  if (!api.canCall()) throw new Error('wix_not_configured')
  return importPages(userId, 'wix', page, maxProducts, s.base_currency, async n => {
    const r = await api.post('/stores/v1/products/query', { query: { paging: { limit: PAGE, offset: (n - 1) * PAGE } }, includeVariants: false }, { timeoutMs: 12000 })
    if (!r.ok) throw new Error(r.status === 403 || r.status === 401 ? 'wix_unauthorized' : `wix_http_${r.status}`)
    const list = (r.data?.products || []) as Record<string, any>[]
    return { items: list.map(p => mapWixProduct(p, s.base_currency)), more: list.length === PAGE }
  })
}

/** `goesOn`: a later part of the same import, added to what is already noted. */
async function saveLastSync(userId: string, source: string, r: SyncStep, goesOn: boolean) {
  const db = supabaseAdmin()
  const s = await getCommerceSettings(userId, db)
  const was = (goesOn && s.last_sync?.[source] || {}) as Record<string, unknown>
  const sum = (k: string, n: number) => (Number(was[k]) || 0) + n
  const last_sync = { ...s.last_sync, [source]: { at: new Date().toISOString(), created: sum('created', r.created), updated: sum('updated', r.updated), skipped: sum('skipped', r.skipped.length), total: sum('total', r.total), complete: !r.next } }
  await db.from('commerce_settings').upsert({ user_id: userId, last_sync, updated_at: new Date().toISOString() }, { onConflict: 'user_id' })
}

/** Latest rates for the base currency: { EGP: 48.5, … } limited to supported currencies. */
export async function fetchExchangeRates(base: string): Promise<Record<string, number>> {
  if (!isCurrency(base)) throw new Error('invalid base')
  const r = await safeFetch(`https://open.er-api.com/v6/latest/${base}`, { httpsOnly: true, timeoutMs: 10000 })
  const data = jsonBody(r.body)
  if (data?.result !== 'success' || !data?.rates) throw new Error('fx_unavailable')
  const out: Record<string, number> = {}
  for (const c of CURRENCY_CODES) {
    const v = Number(data.rates[c])
    if (c !== base && Number.isFinite(v) && v > 0) out[c] = v
  }
  return out
}
