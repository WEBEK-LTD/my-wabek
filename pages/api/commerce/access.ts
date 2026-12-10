// GET /api/commerce/access — plan access + whether the account has set commerce up.
import type { NextApiRequest, NextApiResponse } from 'next'
import { requireMemberAccess } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { getCommerceAccess, isManager } from '@/lib/commerce/access'
import { isMissingDbObject } from '@/lib/db-compat'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const user = await requireMemberAccess(req, res, 'commerce')
  if (!user) return
  const access = await getCommerceAccess(user.userId)
  let migrated = true
  let counts = { products: 0, orders: 0, zones: 0, providers: 0 }
  if (access.commerce) {
    const db = supabaseAdmin()
    const [p, o, z, a] = await Promise.all([
      db.from('commerce_products').select('id', { count: 'exact', head: true }).eq('user_id', user.userId),
      db.from('commerce_orders').select('id', { count: 'exact', head: true }).eq('user_id', user.userId),
      db.from('commerce_delivery_zones').select('id', { count: 'exact', head: true }).eq('user_id', user.userId),
      db.from('commerce_payment_accounts').select('id', { count: 'exact', head: true }).eq('user_id', user.userId).eq('is_active', true),
    ])
    if ([p, o, z, a].some(r => r.error && isMissingDbObject(r.error))) migrated = false
    counts = { products: p.count || 0, orders: o.count || 0, zones: z.count || 0, providers: a.count || 0 }
  }
  return res.status(200).json({ access, migrated, counts, is_manager: isManager(user) })
}
