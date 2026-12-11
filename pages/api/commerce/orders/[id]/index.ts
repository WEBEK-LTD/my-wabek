// GET   /api/commerce/orders/:id   order, items, timeline, payments, installments
// PATCH /api/commerce/orders/:id   { status, notify, tracking, note } | { notes } | { address, delivery_fee } | { approval: 'approve'|'reject' }
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireCommerce, isManager } from '@/lib/commerce/access'
import { getOrder, updateOrderStatus, setOrderAddress, decideApproval } from '@/lib/commerce/orders'
import { ORDER_STATUSES, type OrderStatus } from '@/lib/commerce/constants'
import { TRANSITIONS } from '@/lib/commerce/status'
import { allow, body, isUuid, q, sendError } from '@/lib/commerce/api'
import { outOfScope } from '@/lib/governance/scope'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allow(req, res, ['GET', 'PATCH'])) return
  const c = await requireCommerce(req, res)
  if (!c) return
  const id = q(req, 'id')
  if (!isUuid(id)) return res.status(404).json({ error: 'Order not found' })
  if (await outOfScope(c.user, 'order', id)) return res.status(404).json({ error: 'Order not found', code: 'not_found' })
  const db = supabaseAdmin()
  try {
    if (req.method === 'PATCH') {
      const b = body(req)
      if (b.approval === 'approve' || b.approval === 'reject') {
        if (!isManager(c.user)) return res.status(403).json({ error: 'Only the account owner or a team admin can approve discounts', code: 'member_forbidden' })
        if (!c.access.priceLists) return res.status(403).json({ error: 'Discount approval is included in the Business plan', code: 'plan_feature', feature: 'allow_price_lists' })
        await decideApproval(c.ownerId, id, b.approval === 'approve', c.actorId)
      }
      if (b.status !== undefined) {
        if (!(ORDER_STATUSES as readonly string[]).includes(b.status)) return res.status(400).json({ error: 'Unknown status', code: 'invalid_status' })
        await updateOrderStatus(c.ownerId, id, { to: b.status as OrderStatus, actorId: c.actorId, notify: b.notify !== false, tracking: b.tracking ? String(b.tracking).slice(0, 200) : null, note: b.note || null })
      }
      if (b.address !== undefined) {
        await setOrderAddress(c.ownerId, id, b.address || {}, { actorId: c.actorId, manualFee: b.delivery_fee === undefined || b.delivery_fee === '' ? null : Number(b.delivery_fee) })
      }
      if (b.notes !== undefined) {
        const { error } = await db.from('commerce_orders').update({ notes: String(b.notes || '').slice(0, 2000) || null, updated_at: new Date().toISOString() }).eq('id', id).eq('user_id', c.ownerId)
        if (error) throw error
      }
    }
    const found = await getOrder(db, c.ownerId, id)
    if (!found) return res.status(404).json({ error: 'Order not found' })
    const [ev, pays, inst, zone] = await Promise.all([
      db.from('commerce_order_events').select('*').eq('order_id', id).order('created_at', { ascending: true }).limit(200),
      db.from('commerce_payments').select('id, provider, method, amount, currency, status, url, reference_code, expires_at, paid_at, created_at, installment_id').eq('order_id', id).order('created_at', { ascending: false }),
      db.from('commerce_installments').select('*').eq('order_id', id).order('seq'),
      found.order.delivery_zone_id ? db.from('commerce_delivery_zones').select('id, name').eq('id', found.order.delivery_zone_id).maybeSingle() : Promise.resolve({ data: null }),
    ])
    // Names of team members in the timeline.
    const actorIds = [...new Set((ev.data || []).map(e => e.actor_id).filter(Boolean))]
    const actors: Record<string, string> = {}
    if (actorIds.length) {
      const { data: users } = await db.from('users').select('id, name, email').in('id', actorIds)
      for (const u of users || []) actors[u.id] = u.name || u.email
    }
    return res.status(200).json({
      ...found, events: ev.data || [], payments: pays.data || [], installments: inst.data || [], zone: zone.data || null, actors,
      next_statuses: TRANSITIONS[found.order.status] || [], can_approve: isManager(c.user) && c.access.priceLists,
    })
  } catch (e) { return sendError(res, e, 'order') }
}
