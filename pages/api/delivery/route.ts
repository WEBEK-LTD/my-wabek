import type { NextApiRequest, NextApiResponse } from 'next'
import { requireDelivery, reorderRoute, sendError, isUuid } from '@/lib/delivery/server'
import { isDateKey } from '@/lib/delivery/core'
import { allow, body } from '@/lib/delivery/api'

/** POST /api/delivery/route  { courier_id, date, ids: uuid[] } | { courier_id, date, optimize: true } → { order } */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allow(req, res, ['POST'])) return
  const ctx = await requireDelivery(req, res)
  if (!ctx) return
  const b = body(req)
  if (!isUuid(b.courier_id) || !isDateKey(b.date)) return res.status(400).json({ error: 'courier_id and date are required', code: 'invalid_fields', fields: ['courier_id', 'date'] })
  try {
    const ids = b.optimize === true ? 'optimize' as const : (Array.isArray(b.ids) ? b.ids.filter(isUuid).slice(0, 500) : [])
    return res.status(200).json({ order: await reorderRoute(ctx.db, ctx.ownerId, b.courier_id, b.date, ids) })
  } catch (e) { return sendError(res, e) }
}
