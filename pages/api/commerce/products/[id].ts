// GET/PUT/DELETE /api/commerce/products/:id
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireCommerce } from '@/lib/commerce/access'
import { validateProduct, onProductChanged, type ProductRow } from '@/lib/commerce/catalog'
import { allow, body, isUuid, q, sendError } from '@/lib/commerce/api'
import { applyContactAccess, innerContact, recordAccess } from '@/lib/governance/scope'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allow(req, res, ['GET', 'PUT', 'DELETE'])) return
  const c = await requireCommerce(req, res)
  if (!c) return
  const id = q(req, 'id')
  if (!isUuid(id)) return res.status(404).json({ error: 'Product not found' })
  const db = supabaseAdmin()
  try {
    const { data: before, error } = await db.from('commerce_products').select('*').eq('id', id).eq('user_id', c.ownerId).maybeSingle()
    if (error) throw error
    if (!before) return res.status(404).json({ error: 'Product not found' })

    if (req.method === 'GET') {
      const access = await recordAccess(c.user)
      const { data: alerts } = await applyContactAccess(db.from('commerce_stock_alerts').select(innerContact('*', access)).eq('product_id', id), access).order('created_at', { ascending: false }).limit(100)
      return res.status(200).json({ product: before, alerts: alerts || [] })
    }
    if (req.method === 'DELETE') {
      const { error: delErr } = await db.from('commerce_products').delete().eq('id', id).eq('user_id', c.ownerId)
      if (delErr) throw delErr
      return res.status(200).json({ ok: true })
    }
    const v = validateProduct(body(req), { partial: true })
    if (!v.ok) return res.status(400).json({ error: v.error, field: v.field, code: 'invalid' })
    const { data: after, error: upErr } = await db.from('commerce_products').update({ ...v.values, updated_at: new Date().toISOString() }).eq('id', id).eq('user_id', c.ownerId).select('*').maybeSingle()
    if (upErr) throw upErr
    await onProductChanged(db, before as ProductRow, after as ProductRow)
    return res.status(200).json({ product: after })
  } catch (e) { return sendError(res, e, 'product') }
}
