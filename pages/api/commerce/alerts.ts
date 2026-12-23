// GET    /api/commerce/alerts?status=waiting|notified&product_id=&page=  back-in-stock / price-drop requests
// DELETE /api/commerce/alerts?id=                                        cancel one
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireCommerce } from '@/lib/commerce/access'
import { allow, isUuid, q, page, sendError } from '@/lib/commerce/api'
import { applyContactAccess, innerContact, recordAccess, recordVisible } from '@/lib/governance/scope'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allow(req, res, ['GET', 'DELETE'])) return
  const c = await requireCommerce(req, res)
  if (!c) return
  const db = supabaseAdmin()
  try {
    const access = await recordAccess(c.user)
    if (req.method === 'DELETE') {
      if (!isUuid(q(req, 'id'))) return res.status(404).json({ error: 'Alert not found' })
      const { data: alert } = await db.from('commerce_stock_alerts').select('contact_id').eq('id', q(req, 'id')).eq('user_id', c.ownerId).maybeSingle()
      if (alert && !(await recordVisible(access, 'contact', alert.contact_id))) return res.status(404).json({ error: 'Alert not found' })
      const { error } = await db.from('commerce_stock_alerts').update({ status: 'cancelled' }).eq('id', q(req, 'id')).eq('user_id', c.ownerId)
      if (error) throw error
      return res.status(200).json({ ok: true })
    }
    const pg = page(req, 50)
    let query = applyContactAccess(db.from('commerce_stock_alerts').select(innerContact('*', access), { count: 'exact' }).eq('user_id', c.ownerId), access)
    const status = q(req, 'status')
    if (['waiting', 'notified', 'cancelled'].includes(status)) query = query.eq('status', status)
    if (isUuid(q(req, 'product_id'))) query = query.eq('product_id', q(req, 'product_id'))
    const { data: rows, count, error } = await query.order('created_at', { ascending: false }).range(pg.from, pg.to)
    if (error) throw error
    const data = rows as unknown as { product_id: string }[] | null
    const ids = [...new Set((data || []).map(a => a.product_id))]
    const { data: products } = ids.length ? await db.from('commerce_products').select('id, name, sku, image_url, price, currency, stock_qty, track_inventory, is_active').in('id', ids) : { data: [] }
    return res.status(200).json({ alerts: data || [], products: products || [], total: count || 0, page: pg.page, limit: pg.limit })
  } catch (e) { return sendError(res, e, 'alerts') }
}
