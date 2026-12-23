import type { NextApiRequest, NextApiResponse } from 'next'
import { requireDelivery, getSettings, board, sendError } from '@/lib/delivery/server'
import { allow, dateParam, q } from '@/lib/delivery/api'

/** GET /api/delivery/board?date=YYYY-MM-DD → jobs of the day (+ open earlier ones), couriers, stats */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allow(req, res, ['GET'])) return
  const ctx = await requireDelivery(req, res)
  if (!ctx) return
  try {
    const s = await getSettings(ctx.db, ctx.ownerId)
    const date = dateParam(q(req, 'date'), s.timezone)
    const data = await board(ctx.db, ctx.ownerId, date, ctx.records)
    let store: { lat: number; lng: number } | null = null
    try {
      const { data: cs } = await ctx.db.from('commerce_settings').select('store_lat, store_lng').eq('user_id', ctx.ownerId).maybeSingle()
      if (cs && typeof cs.store_lat === 'number' && typeof cs.store_lng === 'number') store = { lat: cs.store_lat, lng: cs.store_lng }
    } catch { /* no store location */ }
    return res.status(200).json({ ...data, timezone: s.timezone, store, access: ctx.access })
  } catch (e) { return sendError(res, e) }
}
