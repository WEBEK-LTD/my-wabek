import type { NextApiRequest, NextApiResponse } from 'next'
import { courierByToken, courierAction, sendError, planAccess } from '@/lib/delivery/server'
import { LINK_TOKEN_RE } from '@/lib/delivery/core'
import { supabaseAdmin } from '@/lib/supabase'
import { allow, body, publicLimiter, q } from '@/lib/delivery/api'

export const config = { api: { bodyParser: { sizeLimit: '9mb' } } }

/**
 * POST /api/delivery/courier/:token/jobs/:id
 *   { action: 'status', status: 'picked_up'|'on_the_way'|'delivered'|'failed', reason?, note?, cash_collected?, lat?, lng? }
 *   { action: 'otp_send' } | { action: 'otp_verify', code } | { action: 'photo', photo: dataURL } | { action: 'signature', strokes } | { action: 'cash', amount }
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allow(req, res, ['POST'])) return
  if (!(await publicLimiter(req, res))) return
  res.setHeader('Cache-Control', 'no-store')
  const token = q(req, 'token')
  if (!LINK_TOKEN_RE.test(token)) return res.status(404).json({ error: 'Link not found', code: 'not_found' })
  try {
    const db = supabaseAdmin()
    const courier = await courierByToken(db, token)
    if (!courier) return res.status(404).json({ error: 'Link not found', code: 'not_found' })
    if (!(await planAccess(courier.user_id)).delivery) return res.status(403).json({ error: 'Delivery is not available for this account', code: 'plan_feature' })
    return res.status(200).json({ job: await courierAction(db, courier, q(req, 'id'), body(req)) })
  } catch (e) { return sendError(res, e) }
}
