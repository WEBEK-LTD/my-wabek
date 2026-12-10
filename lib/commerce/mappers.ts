// Store product JSON → catalog ProductInput (pure; used by lib/commerce/sync.ts).
import type { ProductInput } from './catalog'
import { isCurrency } from './constants'
import { toNumber } from './money'

const stripHtml = (s: unknown) => String(s || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim()

/** WooCommerce product JSON → ProductInput (pure, exported for tests). */
export function mapWooProduct(p: Record<string, any>, currency: string): ProductInput {
  const price = toNumber(p.price ?? p.sale_price ?? p.regular_price)
  const regular = toNumber(p.regular_price, NaN)
  return {
    external_id: String(p.id),
    sku: p.sku || null,
    name: String(p.name || '').slice(0, 300),
    description: stripHtml(p.short_description || p.description).slice(0, 4000) || null,
    category: p.categories?.[0]?.name || null,
    image_url: p.images?.[0]?.src || null,
    product_url: p.permalink || null,
    price,
    compare_at_price: Number.isFinite(regular) && regular > price ? regular : null,
    currency,
    // Untracked but out of stock → tracked at 0, so "notify me" works and the restock is noticed.
    track_inventory: p.manage_stock === true || p.stock_status === 'outofstock',
    stock_qty: p.manage_stock ? Math.floor(toNumber(p.stock_quantity)) : 0,
    is_active: p.status === 'publish',
  }
}

/** Wix Stores product (catalog v1) → ProductInput (pure, exported for tests). */
export function mapWixProduct(p: Record<string, any>, fallbackCurrency: string): ProductInput {
  const currency = isCurrency(p.priceData?.currency) ? p.priceData.currency : fallbackCurrency
  const price = toNumber(p.priceData?.discountedPrice ?? p.priceData?.price ?? p.price?.discountedPrice ?? p.price?.price)
  const regular = toNumber(p.priceData?.price ?? p.price?.price, NaN)
  const url = p.productPageUrl?.base && p.productPageUrl?.path ? `${String(p.productPageUrl.base).replace(/\/$/, '')}${p.productPageUrl.path}` : null
  return {
    external_id: String(p.id),
    sku: p.sku || null,
    name: String(p.name || '').slice(0, 300),
    description: stripHtml(p.description).slice(0, 4000) || null,
    image_url: p.media?.mainMedia?.image?.url || null,
    product_url: url,
    price,
    compare_at_price: Number.isFinite(regular) && regular > price ? regular : null,
    currency,
    track_inventory: p.stock?.trackInventory === true || p.stock?.inStock === false,
    stock_qty: p.stock?.trackInventory ? Math.floor(toNumber(p.stock?.quantity)) : 0,
    is_active: p.visible !== false,
  }
}

