import type { NextApiRequest, NextApiResponse } from 'next'
import { requireCourierUser, courierRoute, getSettings, saveLocation, sendError } from '@/lib/delivery/server'
import { allow, body, dateParam, q } from '@/lib/delivery/api'

/**
 * Courier mode for signed-in team members (mobile app, bearer token).
 * GET  /api/delivery/me?date= → my route (404 not_courier when I am not a courier)
 * POST /api/delivery/me  { lat, lng } → shares my position
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allow(req, res, ['GET', 'POST'])) return
  const ctx = await requireCourierUser(req, res)
  if (!ctx) return
  try {
    if (req.method === 'POST') {
      const b = body(req)
      await saveLocation(ctx.db, ctx.courier.id, Number(b.lat), Number(b.lng))
      return res.status(200).json({ ok: true })
    }
    const s = await getSettings(ctx.db, ctx.courier.user_id)
    return res.status(200).json(await courierRoute(ctx.db, ctx.courier, dateParam(q(req, 'date'), s.timezone)))
  } catch (e) { return sendError(res, e) }
}
