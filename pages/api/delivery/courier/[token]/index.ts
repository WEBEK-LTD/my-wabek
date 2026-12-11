import type { NextApiRequest, NextApiResponse } from 'next'
import { courierByToken, courierRoute, getSettings, saveLocation, sendError, planAccess } from '@/lib/delivery/server'
import { LINK_TOKEN_RE } from '@/lib/delivery/core'
import { supabaseAdmin } from '@/lib/supabase'
import { allow, body, dateParam, publicLimiter, q } from '@/lib/delivery/api'

/**
 * Courier's secret link (no account needed).
 * GET  /api/delivery/courier/:token?date= → today's route
 * POST /api/delivery/courier/:token  { lat, lng } → shares the courier's position (live ETA)
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allow(req, res, ['GET', 'POST'])) return
  if (!(await publicLimiter(req, res))) return
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Robots-Tag', 'noindex')
  const token = q(req, 'token')
  if (!LINK_TOKEN_RE.test(token)) return res.status(404).json({ error: 'Link not found', code: 'not_found' })
  try {
    const db = supabaseAdmin()
    const courier = await courierByToken(db, token)
    if (!courier) return res.status(404).json({ error: 'Link not found', code: 'not_found' })
    const access = await planAccess(courier.user_id)
    if (!access.delivery) return res.status(403).json({ error: 'Delivery is not available for this account', code: 'plan_feature' })
    if (req.method === 'POST') {
      const b = body(req)
      await saveLocation(db, courier.id, Number(b.lat), Number(b.lng))
      return res.status(200).json({ ok: true })
    }
    const s = await getSettings(db, courier.user_id)
    return res.status(200).json(await courierRoute(db, courier, dateParam(q(req, 'date'), s.timezone)))
  } catch (e) { return sendError(res, e) }
}
