import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { trackingView, sendError } from '@/lib/delivery/server'
import { TRACK_TOKEN_RE } from '@/lib/delivery/core'
import { allow, publicLimiter, q } from '@/lib/delivery/api'

/** GET /api/public/delivery/track/:token — the customer's live delivery status and ETA (no sign-in). */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allow(req, res, ['GET'])) return
  if (!(await publicLimiter(req, res))) return
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Robots-Tag', 'noindex')
  const token = q(req, 'token')
  if (!TRACK_TOKEN_RE.test(token)) return res.status(404).json({ error: 'Not found', code: 'not_found' })
  try {
    const v = await trackingView(supabaseAdmin(), token)
    if (!v) return res.status(404).json({ error: 'Not found', code: 'not_found' })
    return res.status(200).json(v)
  } catch (e) { return sendError(res, e) }
}
