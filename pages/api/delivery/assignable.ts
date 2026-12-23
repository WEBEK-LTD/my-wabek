import type { NextApiRequest, NextApiResponse } from 'next'
import { requireDelivery, assignableOrders, sendError } from '@/lib/delivery/server'
import { allow, q } from '@/lib/delivery/api'

/** GET /api/delivery/assignable?q= → commerce + COD orders ready to deliver with no open delivery */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allow(req, res, ['GET'])) return
  const ctx = await requireDelivery(req, res)
  if (!ctx) return
  try {
    return res.status(200).json({ orders: await assignableOrders(ctx.db, ctx.ownerId, q(req, 'q'), ctx.records) })
  } catch (e) { return sendError(res, e) }
}
