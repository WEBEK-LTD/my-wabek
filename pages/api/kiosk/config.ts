// GET /api/kiosk/config — the paired tablet's configuration (Authorization: Kiosk <token>); doubles as a heartbeat.
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { hitRateLimit } from '@/lib/middleware'
import { deviceFromRequest, kioskConfig } from '@/lib/field-team/kiosk'
import { sendError, str } from '@/lib/field-team/server'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store')
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  try {
    const db = supabaseAdmin()
    const d = await deviceFromRequest(db, req)
    if (!d) return res.status(401).json({ error: 'This tablet is not paired', code: 'not_paired' })
    if (!(await hitRateLimit(`kiosk-config:${d.id}`, 30, 60))) return res.status(429).json({ error: 'Too many requests', code: 'rate_limited' })
    await db.from('kiosk_devices').update({ last_seen_at: new Date().toISOString(), app_version: str(req.query.v, 40) || d.app_version }).eq('id', d.id)
    return res.status(200).json(await kioskConfig(db, d))
  } catch (e) {
    return sendError(res, e, 'kiosk/config')
  }
}
