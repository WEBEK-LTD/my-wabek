// GET/POST /api/commerce/price-lists — price lists by customer type (Business).
// POST { ...list, items?: [{ product_id, price }] }
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireCommerce } from '@/lib/commerce/access'
import { saveFixedPrices } from '@/lib/commerce/price-lists'
import { validateFixedPrices, validatePriceList } from '@/lib/commerce/validate'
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
      const count = async (table: string, listId: string) => {
        const { count: n, error: countError } = await db.from(table).select('price_list_id', { count: 'exact', head: true }).eq('user_id', c.ownerId).eq('price_list_id', listId)
        if (countError) throw countError
        return n || 0
      }
      const price_lists = await Promise.all((data || []).map(async l => {
        const [customers, items] = await Promise.all([count('commerce_customer_price_lists', l.id), count('commerce_price_list_items', l.id)])
        return { ...l, customers, items }
      }))
      return res.status(200).json({ price_lists })
    }
    const b = body(req)
    const v = validatePriceList(b)
    if (!v.ok) return res.status(400).json({ error: v.error, field: v.field, code: 'invalid' })
    const fixed = validateFixedPrices(b)
    if (!fixed.ok) return res.status(400).json({ error: fixed.error, field: fixed.field, code: 'invalid' })
    const { data, error } = await db.from('commerce_price_lists').insert({ ...v.values, user_id: c.ownerId }).select('*').single()
    if (error) throw error
    try {
      await saveFixedPrices(db, c.ownerId, data.id, fixed)
    } catch (e) {
      // Saving again would otherwise leave this list behind without its prices.
      await db.from('commerce_price_lists').delete().eq('id', data.id).eq('user_id', c.ownerId)
      throw e
    }
    return res.status(201).json({ price_list: data })
  } catch (e) { return sendError(res, e, 'price lists') }
}
