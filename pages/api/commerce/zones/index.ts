// GET/POST /api/commerce/zones — delivery zones (radius, polygon, cities).
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireCommerce } from '@/lib/commerce/access'
import { getCommerceSettings } from '@/lib/commerce/settings'
import { validateZone } from '@/lib/commerce/validate'
import { allow, body, sendError } from '@/lib/commerce/api'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allow(req, res, ['GET', 'POST'])) return
  const c = await requireCommerce(req, res)
  if (!c) return
  const db = supabaseAdmin()
  try {
    if (req.method === 'GET') {
      const { data, error } = await db.from('commerce_delivery_zones').select('*').eq('user_id', c.ownerId).order('sort_order').order('created_at')
      if (error) throw error
      const s = await getCommerceSettings(c.ownerId, db)
      return res.status(200).json({ zones: data || [], store: { lat: s.store_lat, lng: s.store_lng, address: s.store_address }, base_currency: s.base_currency })
    }
    const s = await getCommerceSettings(c.ownerId, db)
    const v = validateZone(body(req), s.base_currency)
    if (!v.ok) return res.status(400).json({ error: v.error, field: v.field, code: 'invalid' })
    const { count } = await db.from('commerce_delivery_zones').select('id', { count: 'exact', head: true }).eq('user_id', c.ownerId)
    if ((count || 0) >= 100) return res.status(400).json({ error: 'At most 100 zones', code: 'too_many' })
    const { data, error } = await db.from('commerce_delivery_zones').insert({ ...v.values, user_id: c.ownerId }).select('*').maybeSingle()
    if (error) throw error
    return res.status(201).json({ zone: data })
  } catch (e) { return sendError(res, e, 'zones') }
}
