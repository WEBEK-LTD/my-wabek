// POST /api/commerce/payments/:id — confirm a manual payment (receipt checked) | { action: 'cancel' }
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireCommerce } from '@/lib/commerce/access'
import { confirmManualPayment } from '@/lib/commerce/payments'
import { allow, body, isUuid, q, sendError } from '@/lib/commerce/api'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allow(req, res, ['POST'])) return
  const c = await requireCommerce(req, res)
  if (!c) return
  const id = q(req, 'id')
  if (!isUuid(id)) return res.status(404).json({ error: 'Payment not found' })
  try {
    if (body(req).action === 'cancel') {
      const { data, error } = await supabaseAdmin().from('commerce_payments').update({ status: 'cancelled', updated_at: new Date().toISOString() })
        .eq('id', id).eq('user_id', c.ownerId).eq('status', 'pending').select('id').maybeSingle()
      if (error) throw error
      if (!data) return res.status(409).json({ error: 'Only pending payments can be cancelled', code: 'not_pending' })
      return res.status(200).json({ ok: true })
    }
    const r = await confirmManualPayment(c.ownerId, id, c.actorId)
    return res.status(200).json({ order: r.order })
  } catch (e) { return sendError(res, e, 'payment') }
}
