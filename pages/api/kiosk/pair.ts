// POST /api/kiosk/pair { code, app_version? } → { token, config } — public, rate-limited per IP.
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { getClientIp, hitRateLimit } from '@/lib/middleware'
import { kioskConfig, pairDevice } from '@/lib/field-team/kiosk'
import { isPairCode } from '@/lib/field-team/core/kiosk'
import { body, sendError, str } from '@/lib/field-team/server'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store')
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (!(await hitRateLimit(`kiosk-pair:${getClientIp(req)}`, 10, 600))) return res.status(429).json({ error: 'Too many attempts. Wait a few minutes.', code: 'rate_limited' })
  const b = body(req)
  if (!isPairCode(b.code)) return res.status(400).json({ error: 'Enter the 6-digit code', code: 'invalid_code', field: 'code' })
  try {
    const db = supabaseAdmin()
    const { token, device } = await pairDevice(db, String(b.code), str(b.app_version, 40))
    return res.status(200).json({ token, config: await kioskConfig(db, device) })
  } catch (e) {
    return sendError(res, e, 'kiosk/pair')
  }
}
