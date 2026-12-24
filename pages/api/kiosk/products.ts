// GET /api/kiosk/products?category=&from= — more products for the paired tablet's catalog (Authorization: Kiosk <token>), 60 at a time.
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { hitRateLimit } from '@/lib/middleware'
import { deviceFromRequest, kioskProducts } from '@/lib/field-team/kiosk'
import { HttpError, fieldAccess, sendError, str } from '@/lib/field-team/server'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store')
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  try {
    const db = supabaseAdmin()
    const d = await deviceFromRequest(db, req)
    if (!d) return res.status(401).json({ error: 'This tablet is not paired', code: 'not_paired' })
    if (!(await hitRateLimit(`kiosk-products:${d.id}`, 120, 60))) return res.status(429).json({ error: 'Too many requests', code: 'rate_limited' })
    if (!d.modes.includes('catalog') || !(await fieldAccess(d.user_id)).features.kiosk) throw new HttpError(403, 'mode_disabled', 'This mode is turned off for this tablet')
    return res.status(200).json(await kioskProducts(db, d, { category: str(req.query.category, 200), from: parseInt(String(req.query.from || ''), 10) || 0 }))
  } catch (e) {
    return sendError(res, e, 'kiosk/products')
  }
}
