// POST /api/commerce/payments/:id — confirm a manual payment (receipt checked) | { action: 'cancel' }
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireCommerce } from '@/lib/commerce/access'
import { cancelLinks, confirmManualPayment, releasePending } from '@/lib/commerce/payments'
import { allow, body, isUuid, q, sendError } from '@/lib/commerce/api'
import { outOfScope } from '@/lib/governance/scope'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allow(req, res, ['POST'])) return
  const c = await requireCommerce(req, res)
  if (!c) return
  const id = q(req, 'id')
  if (!isUuid(id)) return res.status(404).json({ error: 'Payment not found' })
  const db = supabaseAdmin()
  try {
    const { data: payment } = await db.from('commerce_payments').select('order_id').eq('id', id).eq('user_id', c.ownerId).maybeSingle()
    if (payment && await outOfScope(c.user, 'order', payment.order_id)) return res.status(404).json({ error: 'Payment not found' })
    if (body(req).action === 'cancel') {
      const { data, error } = await db.from('commerce_payments').update({ status: 'cancelled', updated_at: new Date().toISOString() })
        .eq('id', id).eq('user_id', c.ownerId).eq('status', 'pending').select('id, order_id, provider, provider_ref').maybeSingle()
      if (error) throw error
      if (!data) return res.status(409).json({ error: 'Only pending payments can be cancelled', code: 'not_pending' })
      await releasePending(db, [data.order_id])
      await cancelLinks(db, c.ownerId, [data])
      return res.status(200).json({ ok: true })
    }
    const r = await confirmManualPayment(c.ownerId, id, c.actorId)
    return res.status(200).json({ order: r.order })
  } catch (e) { return sendError(res, e, 'payment') }
}
