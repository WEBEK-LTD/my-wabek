// GET/POST /api/commerce/price-lists — price lists by customer type (Business).
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireCommerce } from '@/lib/commerce/access'
import { validatePriceList } from '@/lib/commerce/validate'
import { allow, body, sendError } from '@/lib/commerce/api'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allow(req, res, ['GET', 'POST'])) return
  const c = await requireCommerce(req, res, { feature: 'price_lists' })
  if (!c) return
  const db = supabaseAdmin()
  try {
    if (req.method === 'GET') {
      const { data, error } = await db.from('commerce_price_lists').select('*').eq('user_id', c.ownerId).order('created_at')
      if (error) throw error
      const ids = (data || []).map(l => l.id)
      const counts: Record<string, { customers: number; items: number }> = {}
      if (ids.length) {
        const [{ data: cust }, { data: items }] = await Promise.all([
          db.from('commerce_customer_price_lists').select('price_list_id').eq('user_id', c.ownerId).in('price_list_id', ids),
          db.from('commerce_price_list_items').select('price_list_id').eq('user_id', c.ownerId).in('price_list_id', ids),
        ])
        for (const id of ids) counts[id] = { customers: 0, items: 0 }
        for (const r of cust || []) counts[r.price_list_id].customers++
        for (const r of items || []) counts[r.price_list_id].items++
      }
      return res.status(200).json({ price_lists: (data || []).map(l => ({ ...l, ...(counts[l.id] || { customers: 0, items: 0 }) })) })
    }
    const v = validatePriceList(body(req))
    if (!v.ok) return res.status(400).json({ error: v.error, field: v.field, code: 'invalid' })
    const { data, error } = await db.from('commerce_price_lists').insert({ ...v.values, user_id: c.ownerId }).select('*').maybeSingle()
    if (error) throw error
    return res.status(201).json({ price_list: data })
  } catch (e) { return sendError(res, e, 'price lists') }
}
