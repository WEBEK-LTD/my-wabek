import type { NextApiRequest, NextApiResponse } from 'next'
import { requireDelivery, updateCourier, sendError, isUuid, check } from '@/lib/delivery/server'
import { allow, body, q } from '@/lib/delivery/api'

/**
 * PATCH  /api/delivery/couriers/:id   { name, phone, vehicle, zone_ids, language, member_user_id, is_active }
 * DELETE /api/delivery/couriers/:id   removes a courier with no deliveries; otherwise deactivates it
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allow(req, res, ['PATCH', 'DELETE'])) return
  const ctx = await requireDelivery(req, res)
  if (!ctx) return
  const id = q(req, 'id')
  if (!isUuid(id)) return res.status(404).json({ error: 'Courier not found' })
  try {
    if (req.method === 'PATCH') return res.status(200).json({ courier: await updateCourier(ctx, id, body(req)) })
    const { count } = await ctx.db.from('delivery_jobs').select('id', { count: 'exact', head: true }).eq('user_id', ctx.ownerId).eq('courier_id', id)
    if (count) {
      const courier = await updateCourier(ctx, id, { is_active: false })
      return res.status(200).json({ courier, deactivated: true })
    }
    check(await ctx.db.from('delivery_couriers').delete().eq('id', id).eq('user_id', ctx.ownerId))
    return res.status(200).json({ deleted: true })
  } catch (e) { return sendError(res, e) }
}
