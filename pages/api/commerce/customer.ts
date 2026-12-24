// GET /api/commerce/customer?contact_id= | ?phone= — commerce view of one
// customer for the inbox side panel: recent orders, open total, price list,
// recurring orders, waiting alerts.
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireMemberAccess } from '@/lib/auth'
import { getCommerceAccess } from '@/lib/commerce/access'
import { allow, isUuid, q, sendError } from '@/lib/commerce/api'
import { applyAccess, recordAccess, recordVisible } from '@/lib/governance/scope'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allow(req, res, ['GET'])) return
  const user = await requireMemberAccess(req, res, 'commerce')
  if (!user) return
  const access = await getCommerceAccess(user.userId)
  if (!access.commerce) return res.status(200).json({ enabled: false })
  const db = supabaseAdmin()
  try {
    const seen = await recordAccess(user)
    let contactId = isUuid(q(req, 'contact_id')) ? q(req, 'contact_id') : null
    let phone = q(req, 'phone').replace(/\D/g, '')
    if (contactId) {
      const { data: ct } = await db.from('contacts').select('phone').eq('id', contactId).eq('user_id', user.userId).maybeSingle()
      if (!ct || !(await recordVisible(seen, 'contact', contactId))) return res.status(404).json({ error: 'Contact not found' })
      phone = String(ct.phone || '').replace(/\D/g, '') || phone
    }
    if (!contactId && phone.length < 7) return res.status(400).json({ error: 'contact_id or phone required' })
    // By phone only: recurring orders and alerts belong to the customer with this number.
    let open = true
    if (!contactId && seen.limited) {
      const { data: ct } = await db.from('contacts').select('id').eq('user_id', user.userId).in('phone', [phone, `+${phone}`]).limit(1)
      open = await recordVisible(seen, 'contact', ct?.[0]?.id)
    }
    const ors = contactId ? `contact_id.eq.${contactId},customer_phone.eq.${phone}` : `customer_phone.eq.${phone}`
    const [orders, subs, alerts, pl] = await Promise.all([
      applyAccess(db.from('commerce_orders').select('id, number, status, payment_status, total, currency, created_at, approval_status').eq('user_id', user.userId).or(ors), seen, 'order').order('created_at', { ascending: false }).limit(5),
      db.from('commerce_subscriptions').select('id, status, next_run_on, interval_unit, interval_count, items').eq('user_id', user.userId).eq('customer_phone', phone).neq('status', 'cancelled').limit(5),
      db.from('commerce_stock_alerts').select('id, kind, product_id, created_at').eq('user_id', user.userId).eq('phone', phone).eq('status', 'waiting').limit(10),
      contactId && access.priceLists ? db.from('commerce_customer_price_lists').select('price_list_id').eq('user_id', user.userId).eq('contact_id', contactId).maybeSingle() : Promise.resolve({ data: null }),
    ])
    let priceList = null
    if (pl.data?.price_list_id) {
      const { data } = await db.from('commerce_price_lists').select('id, name, customer_type, discount_pct').eq('id', pl.data.price_list_id).maybeSingle()
      priceList = data
    }
    const productIds = [...new Set((alerts.data || []).map(a => a.product_id))]
    const { data: products } = productIds.length ? await db.from('commerce_products').select('id, name').in('id', productIds) : { data: [] }
    return res.status(200).json({
      enabled: true, price_lists: access.priceLists, phone,
      orders: orders.data || [], subscriptions: open ? subs.data || [] : [], alerts: open ? alerts.data || [] : [], products: products || [], price_list: priceList,
    })
  } catch (e) { return sendError(res, e, 'customer') }
}
