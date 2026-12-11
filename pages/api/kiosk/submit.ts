// POST /api/kiosk/submit { client_id, mode, created_at, payload } — one customer action from a paired tablet
// (Authorization: Kiosk <token>). Idempotent per client_id: replays from the tablet's offline queue are applied once.
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { hitRateLimit } from '@/lib/middleware'
import { deviceFromRequest, submitKiosk } from '@/lib/field-team/kiosk'
import { body, sendError } from '@/lib/field-team/server'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store')
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  try {
    const db = supabaseAdmin()
    const d = await deviceFromRequest(db, req)
    if (!d) return res.status(401).json({ error: 'This tablet is not paired', code: 'not_paired' })
    if (!(await hitRateLimit(`kiosk-submit:${d.id}`, 120, 60))) return res.status(429).json({ error: 'Too many requests', code: 'rate_limited' })
    const b = body(req)
    const r = await submitKiosk(db, d, { client_id: b.client_id, mode: b.mode, created_at: b.created_at, payload: b.payload })
    await db.from('kiosk_devices').update({ last_seen_at: new Date().toISOString() }).eq('id', d.id)
    return res.status(200).json(r)
  } catch (e) {
    return sendError(res, e, 'kiosk/submit')
  }
}
