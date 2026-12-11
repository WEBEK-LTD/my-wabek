import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { handleCors, rateLimitAsync } from '@/lib/middleware'
import { exchangeInstallToken, sendMktError } from '@/lib/platform-growth/marketplace/server'

const limiter = rateLimitAsync({ maxRequests: 30, windowMs: 60_000 })

// POST /api/v1/marketplace/token { install_token } — partner side of an install.
// The one-time token from the `app.installed` webhook is exchanged ONCE for the
// scoped API key of that installation (valid 10 minutes). No API key needed.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (handleCors(req, res)) return
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (!(await limiter(req, res))) return
  res.setHeader('Cache-Control', 'no-store')
  try {
    return res.status(200).json(await exchangeInstallToken(supabaseAdmin(), req.body?.install_token))
  } catch (e) {
    return sendMktError(res, e)
  }
}
