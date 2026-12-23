// Product catalog: validation, the upsert API used by store connectors
// (WooCommerce, Wix here; Salla / Zid / Shopify / Trendyol / Ikas from
// lib/integrations), stock movements, and the alerts they trigger
// (back in stock, price drop, low stock). Server-side only.
//
// Connector usage:
//   import { upsertProducts } from '@/lib/commerce'
//   await upsertProducts(ownerId, 'salla', [{ external_id: '123', name: 'Mug', price: 45, currency: 'SAR', stock_qty: 3, track_inventory: true }])
// Rows are keyed on (user_id, external_source, external_id): re-sending the
// same product updates it; manual edits to price / stock are overwritten by the
// next sync of that source.
import { supabaseAdmin } from '@/lib/supabase'
import { isCurrency, SOURCE_RE } from './constants'
import { roundMoney, toNumber, formatMoney } from './money'
import { messageText, renderText, normLang } from './status'
import { sendText, notifyAccount } from './messaging'
import type { DB } from './settings'

export interface ProductRow {
  id: string
  user_id: string
  external_source: string
  external_id: string
  sku: string | null
  name: string
  description: string | null
  category: string | null
  image_url: string | null
  product_url: string | null
  price: number
  compare_at_price: number | null
  currency: string
  vat_rate: number | null
  track_inventory: boolean
  stock_qty: number
  low_stock_threshold: number | null
  low_stock_alerted_at: string | null
  is_active: boolean
  meta_retailer_id: string | null
  attributes: Record<string, unknown>
  synced_at: string | null
  created_at: string
  updated_at: string
}

export interface ProductInput {
  external_id?: string
  sku?: string | null
  name?: string
  description?: string | null
  category?: string | null
  image_url?: string | null
  product_url?: string | null
  price?: number | string
  compare_at_price?: number | string | null
  currency?: string
  vat_rate?: number | string | null
  track_inventory?: boolean
  stock_qty?: number | string
  low_stock_threshold?: number | string | null
  is_active?: boolean
  meta_retailer_id?: string | null
  attributes?: Record<string, unknown>
}

const str = (v: unknown, max: number): string | null => {
  if (v === null || v === undefined) return null
  const s = String(v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim()
  return s ? s.slice(0, max) : null
}
const httpUrl = (v: unknown): string | null => {
  const s = str(v, 2000)
  if (!s) return null
  try { const u = new URL(s); return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : null } catch { return null }
}

export type ProductValidation = { ok: true; values: Record<string, unknown> } | { ok: false; error: string; field: string }

/**
 * Validates a create / update body. `partial` = only the given fields.
 * Currency defaults to the account's base currency.
 */
export function validateProduct(body: ProductInput, opts: { partial?: boolean; baseCurrency?: string } = {}): ProductValidation {
  const v: Record<string, unknown> = {}
  const has = (k: keyof ProductInput) => body[k] !== undefined
  if (!opts.partial || has('name')) {
    const name = str(body.name, 300)
    if (!name) return { ok: false, error: 'Name is required', field: 'name' }
    v.name = name
  }
  if (!opts.partial || has('price')) {
    const price = toNumber(body.price, NaN)
    if (!Number.isFinite(price) || price < 0 || price > 1e10) return { ok: false, error: 'Price must be 0 or more', field: 'price' }
    v.price = price
  }
  if (!opts.partial || has('currency')) {
    const c = String(body.currency || opts.baseCurrency || 'USD').toUpperCase()
    if (!isCurrency(c)) return { ok: false, error: 'Unsupported currency', field: 'currency' }
    v.currency = c
  }
  if (has('compare_at_price')) {
    const c = body.compare_at_price === null || body.compare_at_price === '' ? null : toNumber(body.compare_at_price, NaN)
    if (c !== null && (!Number.isFinite(c) || c < 0)) return { ok: false, error: 'Invalid compare-at price', field: 'compare_at_price' }
    v.compare_at_price = c
  }
  if (has('vat_rate')) {
    const r = body.vat_rate === null || body.vat_rate === '' ? null : toNumber(body.vat_rate, NaN)
    if (r !== null && (!Number.isFinite(r) || r < 0 || r > 100)) return { ok: false, error: 'VAT rate must be between 0 and 100', field: 'vat_rate' }
    v.vat_rate = r
  }
  if (has('stock_qty')) {
    const q = Math.floor(toNumber(body.stock_qty, NaN))
    if (!Number.isFinite(q) || q < -1e6 || q > 1e9) return { ok: false, error: 'Invalid stock quantity', field: 'stock_qty' }
    v.stock_qty = q
  }
  if (has('low_stock_threshold')) {
    const t = body.low_stock_threshold === null || body.low_stock_threshold === '' ? null : Math.floor(toNumber(body.low_stock_threshold, NaN))
    if (t !== null && (!Number.isFinite(t) || t < 0)) return { ok: false, error: 'Invalid low-stock threshold', field: 'low_stock_threshold' }
    v.low_stock_threshold = t
  }
  if (has('sku')) v.sku = str(body.sku, 100)
  if (has('description')) v.description = str(body.description, 4000)
  if (has('category')) v.category = str(body.category, 120)
  if (has('image_url')) v.image_url = httpUrl(body.image_url)
  if (has('product_url')) v.product_url = httpUrl(body.product_url)
  if (has('meta_retailer_id')) v.meta_retailer_id = str(body.meta_retailer_id, 100)
  if (has('track_inventory')) v.track_inventory = body.track_inventory === true
  if (has('is_active')) v.is_active = body.is_active !== false
  if (has('attributes') && body.attributes && typeof body.attributes === 'object' && !Array.isArray(body.attributes)) {
    const json = JSON.stringify(body.attributes)
    if (json.length <= 8000) v.attributes = body.attributes
  }
  return { ok: true, values: v }
}

export interface UpsertResult { created: number; updated: number; skipped: { external_id: string; error: string }[] }

/**
 * Creates or updates products from an external source (connectors). Before /
 * after values are compared so price drops and restocks notify the customers
 * who asked. `room`: how many new products still fit in the plan (default: any number).
 */
export async function upsertProducts(userId: string, source: string, items: ProductInput[], opts: { baseCurrency?: string; room?: number } = {}): Promise<UpsertResult> {
  if (!SOURCE_RE.test(source)) throw new Error('invalid source')
  const db = supabaseAdmin()
  const out: UpsertResult = { created: 0, updated: 0, skipped: [] }
  const now = new Date().toISOString()
  let room = opts.room ?? Infinity
  const insert = async (rows: Record<string, unknown>[]) => (await db.from('commerce_products').insert(rows)).error
  for (let i = 0; i < items.length; i += 200) {
    const chunk = items.slice(i, i + 200)
    const ids = chunk.map(p => str(p.external_id, 200)).filter((x): x is string => !!x)
    const { data: existing, error } = await db.from('commerce_products').select('*').eq('user_id', userId).eq('external_source', source).in('external_id', ids.length ? ids : ['-'])
    if (error) throw new Error(error.message)
    const byId = new Map((existing || []).map(r => [String(r.external_id), r as ProductRow]))
    const changed: { before: ProductRow; extId: string; values: Record<string, unknown> }[] = []
    const added = new Map<string, Record<string, unknown>>()
    for (const item of chunk) {
      const extId = str(item.external_id, 200)
      if (!extId) { out.skipped.push({ external_id: '', error: 'external_id required' }); continue }
      const before = byId.get(extId)
      const v = validateProduct({ track_inventory: false, is_active: true, ...item }, { partial: !!before, baseCurrency: opts.baseCurrency })
      if (!v.ok) { out.skipped.push({ external_id: extId, error: v.error }); continue }
      if (before) changed.push({ before, extId, values: v.values })
      else if (added.has(extId) || room-- > 0) added.set(extId, { ...v.values, user_id: userId, external_source: source, external_id: extId, synced_at: now })
      else out.skipped.push({ external_id: extId, error: 'plan_limit' })
    }
    for (let n = 0; n < changed.length; n += 10) {
      await Promise.all(changed.slice(n, n + 10).map(async ({ before, extId, values }) => {
        const { data: after, error: upErr } = await db.from('commerce_products')
          .update({ ...values, synced_at: now, updated_at: now }).eq('id', before.id).select('*').maybeSingle()
        if (upErr || !after) { out.skipped.push({ external_id: extId, error: upErr?.message || 'update failed' }); return }
        out.updated++
        await onProductChanged(db, before, after as ProductRow)
      }))
    }
    // All at once; one by one only to find the row that is refused.
    if (added.size && await insert([...added.values()])) {
      for (const [extId, row] of added) {
        const insErr = await insert([row])
        if (insErr) out.skipped.push({ external_id: extId, error: insErr.message })
        else out.created++
      }
    } else out.created += added.size
  }
  return out
}

export const inStock = (p: Pick<ProductRow, 'track_inventory' | 'stock_qty' | 'is_active'>) => p.is_active && (!p.track_inventory || p.stock_qty > 0)

/**
 * After any product change: notify waiting customers (back in stock / price
 * drop) and the owner (low stock, once until it is restocked). Never throws.
 */
export async function onProductChanged(db: DB, before: ProductRow | null, after: ProductRow): Promise<void> {
  try {
    if (before && !inStock(before) && inStock(after)) await notifyAlerts(db, after, 'back_in_stock')
    if (before && Number(after.price) < Number(before.price) && inStock(after)) await notifyAlerts(db, after, 'price_drop', Number(before.price))
    await checkLowStock(db, after)
  } catch (e) {
    console.error('[commerce] product change hooks failed:', (e as Error)?.message)
  }
}

async function notifyAlerts(db: DB, product: ProductRow, kind: 'back_in_stock' | 'price_drop', oldPrice?: number) {
  const { data: alerts } = await db.from('commerce_stock_alerts').select('*')
    .eq('user_id', product.user_id).eq('product_id', product.id).eq('kind', kind).eq('status', 'waiting').limit(500)
  for (const a of alerts || []) {
    // Price drop: only below the price the customer saw when they asked.
    if (kind === 'price_drop' && a.price_at_signup !== null && Number(product.price) >= Number(a.price_at_signup)) continue
    const lang = normLang(a.language)
    const text = renderText(messageText(kind === 'back_in_stock' ? 'back_in_stock' : 'price_dropped', lang), {
      product: product.name,
      price: formatMoney(product.price, product.currency, lang),
      old_price: formatMoney(a.price_at_signup ?? oldPrice ?? product.price, product.currency, lang),
    }) + (product.product_url ? `\n${product.product_url}` : '')
    const r = await sendText({ userId: product.user_id, phone: a.phone, text, contactId: a.contact_id })
    // Outside the window without a template the alert stays waiting for the next change.
    if (r.ok) await db.from('commerce_stock_alerts').update({ status: 'notified', notified_at: new Date().toISOString() }).eq('id', a.id)
  }
}

async function checkLowStock(db: DB, p: ProductRow) {
  if (!p.track_inventory || !p.is_active) return
  let threshold = p.low_stock_threshold
  if (threshold === null || threshold === undefined) {
    const { data } = await db.from('commerce_settings').select('low_stock_threshold').eq('user_id', p.user_id).maybeSingle()
    threshold = toNumber(data?.low_stock_threshold, 5)
  }
  if (p.stock_qty > threshold) {
    if (p.low_stock_alerted_at) await db.from('commerce_products').update({ low_stock_alerted_at: null }).eq('id', p.id)
    return
  }
  if (p.low_stock_alerted_at) return
  await db.from('commerce_products').update({ low_stock_alerted_at: new Date().toISOString() }).eq('id', p.id)
  const out = p.stock_qty <= 0
  await notifyAccount(p.user_id, {
    code: out ? 'commerce_out_of_stock' : 'commerce_low_stock', type: 'warning',
    title: out ? 'Out of stock' : 'Low stock',
    body: out ? `${p.name} is out of stock.` : `${p.name}: ${p.stock_qty} left.`,
    link: `/dashboard/commerce/products?q=${encodeURIComponent(p.sku || p.name)}`,
    params: { product: p.name, qty: p.stock_qty },
  })
}

/**
 * Moves stock by `delta` for products that track inventory (orders reserve with
 * a negative delta; cancellations put it back). Read-modify-write per product.
 */
export async function adjustStock(db: DB, userId: string, moves: { productId: string; delta: number }[]): Promise<void> {
  for (const m of moves) {
    if (!m.productId || !m.delta) continue
    const { data: before } = await db.from('commerce_products').select('*').eq('id', m.productId).eq('user_id', userId).maybeSingle()
    if (!before || !before.track_inventory) continue
    const { data: after } = await db.from('commerce_products')
      .update({ stock_qty: Number(before.stock_qty) + m.delta, updated_at: new Date().toISOString() })
      .eq('id', m.productId).eq('stock_qty', before.stock_qty).select('*').maybeSingle()
    if (!after) {
      // Lost a race with another order: one retry on fresh values.
      const { data: again } = await db.from('commerce_products').select('*').eq('id', m.productId).maybeSingle()
      if (again) {
        const { data: after2 } = await db.from('commerce_products').update({ stock_qty: Number(again.stock_qty) + m.delta, updated_at: new Date().toISOString() }).eq('id', m.productId).select('*').maybeSingle()
        if (after2) await onProductChanged(db, again as ProductRow, after2 as ProductRow)
      }
      continue
    }
    await onProductChanged(db, before as ProductRow, after as ProductRow)
  }
}

/** Finds a product by the code a customer typed (SKU, retailer id, or id prefix). */
export async function findProductByCode(db: DB, userId: string, code: string): Promise<ProductRow | null> {
  const c = String(code || '').trim().slice(0, 100)
  if (!c) return null
  const { data: bySku } = await db.from('commerce_products').select('*').eq('user_id', userId).ilike('sku', c).limit(1)
  if (bySku?.[0]) return bySku[0] as ProductRow
  const { data: byRetailer } = await db.from('commerce_products').select('*').eq('user_id', userId).eq('meta_retailer_id', c).limit(1)
  if (byRetailer?.[0]) return byRetailer[0] as ProductRow
  if (/^[0-9a-f-]{36}$/i.test(c)) {
    const { data } = await db.from('commerce_products').select('*').eq('user_id', userId).eq('id', c).maybeSingle()
    if (data) return data as ProductRow
  }
  return null
}

/** Short code customers can type for a product (SKU, else first 8 chars of the id). */
export const productCode = (p: Pick<ProductRow, 'sku' | 'id'>) => (p.sku && /^[\p{L}\p{N}_.-]{1,64}$/u.test(p.sku) ? p.sku : p.id)

export const priceRounded = (p: Pick<ProductRow, 'price' | 'currency'>) => roundMoney(p.price, p.currency)
