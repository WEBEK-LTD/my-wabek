// PUT/DELETE /api/commerce/zones/:id
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireCommerce } from '@/lib/commerce/access'
import { getCommerceSettings } from '@/lib/commerce/settings'
import { validateZone } from '@/lib/commerce/validate'
import { allow, body, isUuid, q, sendError } from '@/lib/commerce/api'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allow(req, res, ['PUT', 'DELETE'])) return
  const c = await requireCommerce(req, res)
  if (!c) return
  const id = q(req, 'id')
  if (!isUuid(id)) return res.status(404).json({ error: 'Zone not found' })
  const db = supabaseAdmin()
  try {
    if (req.method === 'DELETE') {
      const { error } = await db.from('commerce_delivery_zones').delete().eq('id', id).eq('user_id', c.ownerId)
      if (error) throw error
      return res.status(200).json({ ok: true })
    }
    const s = await getCommerceSettings(c.ownerId, db)
    const v = validateZone(body(req), s.base_currency)
    if (!v.ok) return res.status(400).json({ error: v.error, field: v.field, code: 'invalid' })
    const { data, error } = await db.from('commerce_delivery_zones').update({ ...v.values, updated_at: new Date().toISOString() }).eq('id', id).eq('user_id', c.ownerId).select('*').maybeSingle()
    if (error) throw error
    if (!data) return res.status(404).json({ error: 'Zone not found' })
    return res.status(200).json({ zone: data })
  } catch (e) { return sendError(res, e, 'zone') }
}
