// POST   /api/commerce/orders/:id/installments { count, first_due, unit, every }  split what is due into installments
// DELETE /api/commerce/orders/:id/installments  remove the unpaid installments
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireCommerce } from '@/lib/commerce/access'
import { assertNotOnHold, getOrder, logEvent } from '@/lib/commerce/orders'
import { splitInstallments, toNumber } from '@/lib/commerce/money'
import { installmentDueDates, parseDay } from '@/lib/commerce/schedule'
import { INTERVAL_UNITS, type IntervalUnit } from '@/lib/commerce/constants'
import { allow, body, isUuid, q, sendError } from '@/lib/commerce/api'
import { outOfScope } from '@/lib/governance/scope'
import { audit } from '@/lib/governance/audit'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allow(req, res, ['POST', 'DELETE'])) return
  const c = await requireCommerce(req, res)
  if (!c) return
  const id = q(req, 'id')
  if (!isUuid(id)) return res.status(404).json({ error: 'Order not found' })
  if (await outOfScope(c.user, 'order', id)) return res.status(404).json({ error: 'Order not found', code: 'not_found' })
  const db = supabaseAdmin()
  try {
    const found = await getOrder(db, c.ownerId, id)
    if (!found) return res.status(404).json({ error: 'Order not found' })
    const { order } = found
    if (req.method === 'DELETE') {
      const { error } = await db.from('commerce_installments').delete().eq('order_id', id).eq('user_id', c.ownerId).eq('status', 'due')
      if (error) throw error
      await logEvent(db, order, 'installments', { to: 'removed', actorId: c.actorId })
      await audit(req, c.user, { action: 'delete', entity_type: 'order', entity_id: id, summary: `#${order.number} installments` })
      return res.status(200).json({ ok: true })
    }
    const b = body(req)
    const count = Math.floor(Number(b.count))
    if (!(count >= 2 && count <= 36)) return res.status(400).json({ error: 'Choose between 2 and 36 installments', field: 'count', code: 'invalid' })
    if (!parseDay(b.first_due)) return res.status(400).json({ error: 'Choose the first due date', field: 'first_due', code: 'invalid' })
    const unit = (INTERVAL_UNITS as readonly string[]).includes(b.unit) ? b.unit as IntervalUnit : 'month'
    const every = Math.min(12, Math.max(1, Math.floor(Number(b.every) || 1)))
    if (['cancelled', 'returned'].includes(order.status)) return res.status(400).json({ error: 'This order is closed', code: 'order_closed' })
    assertNotOnHold(order)
    const { count: existing } = await db.from('commerce_installments').select('id', { count: 'exact', head: true }).eq('order_id', id).eq('status', 'due')
    if (existing) return res.status(409).json({ error: 'This order already has an installment plan', code: 'plan_exists' })
    const due = toNumber(order.total) - toNumber(order.amount_paid)
    if (!(due > 0) || order.payment_status === 'refunded') return res.status(400).json({ error: 'Nothing left to pay on this order', code: 'nothing_due' })
    const { data: paidRows } = await db.from('commerce_installments').select('seq').eq('order_id', id).order('seq', { ascending: false }).limit(1)
    const startSeq = (paidRows?.[0]?.seq || 0) + 1
    const amounts = splitInstallments(due, count, order.currency)
    const dates = installmentDueDates(b.first_due, count, unit, every)
    const rows = amounts.map((amount, i) => ({ user_id: c.ownerId, order_id: id, seq: startSeq + i, amount, currency: order.currency, due_date: dates[i] }))
    const { data, error } = await db.from('commerce_installments').insert(rows).select('*')
    if (error) throw error
    await logEvent(db, order, 'installments', { to: 'created', actorId: c.actorId, details: { count, first_due: b.first_due, unit, every } })
    await audit(req, c.user, { action: 'create', entity_type: 'order', entity_id: id, summary: `#${order.number} installments`, after: { count, first_due: b.first_due, unit, every } })
    return res.status(201).json({ installments: data })
  } catch (e) { return sendError(res, e, 'installments') }
}
