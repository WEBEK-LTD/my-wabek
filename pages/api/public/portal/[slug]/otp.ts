import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { getClientIp } from '@/lib/middleware'
import { portalBySlug, requestCode, sendError } from '@/lib/portal/server'

/**
 * POST /api/public/portal/:slug/otp { phone } — send a sign-in code on WhatsApp
 * from the business's own number. Same answer whether or not the number is a
 * customer. Limits: 3 codes / number / 15 min, 10 / IP / 15 min; 5 wrong codes lock the number for 30 min.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store')
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ error: 'Method not allowed' }) }
  try {
    const db = supabaseAdmin()
    const portal = await portalBySlug(db, String(req.query.slug || ''))
    if (!portal) return res.status(404).json({ error: 'Not found' })
    const r = await requestCode(db, portal, String((req.body || {}).phone || ''), getClientIp(req))
    if (!r.ok) {
      if (r.retryAfter) res.setHeader('Retry-After', String(r.retryAfter))
      return res.status(r.status).json({ error: r.code, code: r.code, retry_after: r.retryAfter ?? null })
    }
    return res.status(200).json({ ok: true })
  } catch (e) {
    return sendError(res, e)
  }
}
