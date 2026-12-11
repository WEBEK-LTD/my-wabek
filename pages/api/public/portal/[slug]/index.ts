import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { rateLimitAsync } from '@/lib/middleware'
import { brandingOut, portalBySlug, sendError } from '@/lib/portal/server'

const limiter = rateLimitAsync({ maxRequests: 120, windowMs: 60_000 })

/** GET /api/public/portal/:slug — branding + sections of a live portal (no customer data). */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return res.status(405).json({ error: 'Method not allowed' }) }
  if (!(await limiter(req, res))) return
  res.setHeader('Cache-Control', 'no-store')
  try {
    const portal = await portalBySlug(supabaseAdmin(), String(req.query.slug || ''))
    if (!portal) return res.status(404).json({ error: 'Not found' })
    return res.status(200).json({ portal: brandingOut(portal) })
  } catch (e) {
    return sendError(res, e)
  }
}
