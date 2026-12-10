// GET  /api/v1/commerce/products?q=&sku=&source=&page=&limit=   list the catalog
// POST /api/v1/commerce/products   { source?, products: [ { external_id, name, price, … } ] }  create / update (max 500 per call)
// Docs: /docs/api/commerce
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { v1Commerce, publicProduct } from '@/lib/commerce/v1'
import { upsertProducts, type ProductInput } from '@/lib/commerce/catalog'
import { getCommerceSettings } from '@/lib/commerce/settings'
import { SOURCE_RE } from '@/lib/commerce/constants'
import { body as readBody, page, likeTerm, q, sendError } from '@/lib/commerce/api'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'POST' && req.method !== 'OPTIONS') return res.status(405).json({ error: 'Method not allowed' })
  const c = await v1Commerce(req, res, { write: req.method === 'POST' })
  if (!c) return
  const db = supabaseAdmin()
  try {
    if (req.method === 'GET') {
      const pg = page(req, 50)
      let query = db.from('commerce_products').select('*', { count: 'exact' }).eq('user_id', c.userId)
      const term = likeTerm(q(req, 'q'))
      if (term) query = query.or(`name.ilike.%${term}%,sku.ilike.%${term}%`)
      if (q(req, 'sku')) query = query.eq('sku', q(req, 'sku').slice(0, 100))
      if (q(req, 'source')) query = query.eq('external_source', q(req, 'source').slice(0, 32))
      const { data, count, error } = await query.order('updated_at', { ascending: false }).range(pg.from, pg.to)
      if (error) throw error
      return res.status(200).json({ products: (data || []).map(publicProduct), total: count || 0, page: pg.page, limit: pg.limit })
    }
    const b = readBody(req)
    const source = String(b.source || 'api').toLowerCase()
    if (!SOURCE_RE.test(source) || source === 'manual') return res.status(400).json({ error: 'Invalid source', code: 'invalid_source' })
    const items: ProductInput[] = Array.isArray(b.products) ? b.products : b.external_id ? [b as ProductInput] : []
    if (!items.length) return res.status(400).json({ error: 'products required', code: 'invalid' })
    if (items.length > 500) return res.status(400).json({ error: 'At most 500 products per request', code: 'too_many' })
    // Plan limit: new products only up to max_products.
    let allowed = items
    if (c.access.maxProducts >= 0) {
      const { count } = await db.from('commerce_products').select('id', { count: 'exact', head: true }).eq('user_id', c.userId)
      const ids = items.map(i => String(i.external_id || '')).filter(Boolean)
      const { data: existing } = await db.from('commerce_products').select('external_id').eq('user_id', c.userId).eq('external_source', source).in('external_id', ids.length ? ids : ['-'])
      const have = new Set((existing || []).map(r => String(r.external_id)))
      let room = Math.max(0, c.access.maxProducts - (count || 0))
      allowed = items.filter(i => have.has(String(i.external_id)) || room-- > 0)
    }
    const s = await getCommerceSettings(c.userId, db)
    const r = await upsertProducts(c.userId, source, allowed, { baseCurrency: s.base_currency })
    const overLimit = items.length - allowed.length
    return res.status(200).json({ created: r.created, updated: r.updated, skipped: [...r.skipped, ...(overLimit ? [{ external_id: '*', error: `${overLimit} new products over the plan limit` }] : [])] })
  } catch (e) { return sendError(res, e, 'v1 products') }
}
