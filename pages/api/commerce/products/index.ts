// GET  /api/commerce/products?q=&status=active|inactive|low|out&source=&page=&limit=
// POST /api/commerce/products   create a manual product
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireCommerce, productLimitReached, PRODUCT_LIMIT_ERROR } from '@/lib/commerce/access'
import { validateProduct, onProductChanged, type ProductRow } from '@/lib/commerce/catalog'
import { getCommerceSettings } from '@/lib/commerce/settings'
import { allow, body, q, page, likeTerm, sendError } from '@/lib/commerce/api'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allow(req, res, ['GET', 'POST'])) return
  const c = await requireCommerce(req, res)
  if (!c) return
  const db = supabaseAdmin()
  try {
    if (req.method === 'GET') {
      const pg = page(req, 25)
      let query = db.from('commerce_products').select('*', { count: 'exact' }).eq('user_id', c.ownerId)
      const term = likeTerm(q(req, 'q'))
      if (term) query = query.or(`name.ilike.%${term}%,sku.ilike.%${term}%,category.ilike.%${term}%`)
      const status = q(req, 'status')
      if (status === 'active') query = query.eq('is_active', true)
      if (status === 'inactive') query = query.eq('is_active', false)
      if (status === 'out') query = query.eq('track_inventory', true).lte('stock_qty', 0)
      if (status === 'low') query = query.eq('track_inventory', true).not('low_stock_alerted_at', 'is', null)
      const source = q(req, 'source')
      if (source) query = query.eq('external_source', source)
      if (q(req, 'ids')) query = query.in('id', q(req, 'ids').split(',').filter(x => /^[0-9a-f-]{36}$/i.test(x)).slice(0, 100))
      const { data, count, error } = await query.order('updated_at', { ascending: false }).range(pg.from, pg.to)
      if (error) throw error
      // Waiting alerts per product (for the "notify me" column).
      const ids = (data || []).map(p => p.id)
      const alerts: Record<string, number> = {}
      if (ids.length) {
        const { data: rows } = await db.from('commerce_stock_alerts').select('product_id').eq('user_id', c.ownerId).eq('status', 'waiting').in('product_id', ids)
        for (const r of rows || []) alerts[r.product_id] = (alerts[r.product_id] || 0) + 1
      }
      return res.status(200).json({ products: (data || []).map(p => ({ ...p, waiting_alerts: alerts[p.id] || 0 })), total: count || 0, page: pg.page, limit: pg.limit, max_products: c.access.maxProducts })
    }

    if (await productLimitReached(c.ownerId, c.access)) return res.status(403).json(PRODUCT_LIMIT_ERROR(c.access.maxProducts))
    const s = await getCommerceSettings(c.ownerId, db)
    const v = validateProduct({ track_inventory: false, is_active: true, ...body(req) }, { baseCurrency: s.base_currency })
    if (!v.ok) return res.status(400).json({ error: v.error, field: v.field, code: 'invalid' })
    const { data, error } = await db.from('commerce_products').insert({ ...v.values, user_id: c.ownerId, external_source: 'manual' }).select('*').maybeSingle()
    if (error) throw error
    await onProductChanged(db, null, data as ProductRow)
    return res.status(201).json({ product: data })
  } catch (e) { return sendError(res, e, 'products') }
}
