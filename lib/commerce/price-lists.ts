// Fixed prices of a price list (commerce_price_list_items). Server-side only.
import { selectAll } from '@/lib/reports/server'
import type { DB } from './settings'
import type { ProductRow } from './catalog'
import type { FixedPrices } from './validate'

const CHUNK = 200 // ids in one request; more make the URL too long

/** Every fixed price of a list, with its product. */
export const fixedPrices = (db: DB, listId: string) =>
  selectAll<{ product_id: string; price: number; product: Partial<ProductRow> | null }>(db.from('commerce_price_list_items')
    .select('product_id, price, product:commerce_products(id, name, sku, price, currency, image_url, track_inventory, stock_qty, is_active)')
    .eq('price_list_id', listId).order('created_at').order('id'))

/** Sets `items` and deletes `removed`. The other fixed prices of the list stay as they are. */
export async function saveFixedPrices(db: DB, ownerId: string, listId: string, { items, removed }: FixedPrices): Promise<void> {
  for (let i = 0; i < items.length; i += CHUNK) {
    const part = items.slice(i, i + CHUNK)
    const { data: owned, error } = await db.from('commerce_products').select('id').eq('user_id', ownerId).in('id', part.map(x => x.product_id))
    if (error) throw error
    const ok = new Set((owned || []).map(r => String(r.id)))
    const rows = part.filter(x => ok.has(x.product_id)).map(x => ({ user_id: ownerId, price_list_id: listId, ...x }))
    if (!rows.length) continue
    const { error: saveError } = await db.from('commerce_price_list_items').upsert(rows, { onConflict: 'price_list_id,product_id' })
    if (saveError) throw saveError
  }
  for (let i = 0; i < removed.length; i += CHUNK) {
    const { error } = await db.from('commerce_price_list_items').delete().eq('user_id', ownerId).eq('price_list_id', listId).in('product_id', removed.slice(i, i + CHUNK))
    if (error) throw error
  }
}
