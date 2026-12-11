import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { getClientIp } from '@/lib/middleware'
import { exchangePairingCode, sendError } from '@/lib/extension/server'

/**
 * POST /api/extension/pair { code, label? } — called by the extension.
 * Exchanges a pairing code from the dashboard for a scoped token (shown once).
 * 10 attempts per IP per 15 minutes.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store')
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ error: 'Method not allowed' }) }
  const b = (req.body || {}) as Record<string, unknown>
  try {
    const r = await exchangePairingCode(supabaseAdmin(), b.code, { ip: getClientIp(req), userAgent: String(req.headers['user-agent'] || ''), label: b.label })
    if (!r.ok) {
      if (r.code === 'rate_limited') res.setHeader('Retry-After', '900')
      return res.status(r.status).json({ error: r.code === 'invalid_code' ? 'This code is wrong or has expired' : r.code === 'device_limit' ? 'All paired browsers of your plan are in use' : r.code === 'plan_feature' ? 'Your plan does not include the Chrome extension' : 'Too many attempts. Try again later.', code: r.code })
    }
    return res.status(200).json({ token: r.token, expires_at: r.expires_at })
  } catch (e) {
    return sendError(res, e)
  }
}
