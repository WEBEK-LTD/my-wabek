import type { NextApiRequest, NextApiResponse } from 'next'
import { requireDelivery, assignableOrders, sendError } from '@/lib/delivery/server'
import { allow, q } from '@/lib/delivery/api'

/** GET /api/delivery/assignable?q=&limit= → commerce + COD orders ready to deliver with no open delivery, oldest first, and their total */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allow(req, res, ['GET'])) return
  const ctx = await requireDelivery(req, res)
  if (!ctx) return
  try {
    const limit = Math.min(1000, Math.max(1, Math.floor(Number(q(req, 'limit'))) || 100))
    return res.status(200).json(await assignableOrders(ctx.db, ctx.ownerId, q(req, 'q'), ctx.records, limit))
  } catch (e) { return sendError(res, e) }
}
