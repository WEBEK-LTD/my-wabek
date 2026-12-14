import type { NextApiRequest, NextApiResponse } from 'next'
import { sameOrigin, stopImpersonation } from '@/lib/impersonation/server'

/**
 * POST /api/admin/impersonate/stop → { redirect, restored }
 * Ends the support session (also once it has expired), restores the admin's
 * own session from the HttpOnly admin cookie and clears it. Authenticated by
 * the cookies themselves (the support token may already be expired).
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'Method not allowed' })
  }
  res.setHeader('Cache-Control', 'no-store')
  if (!sameOrigin(req)) return res.status(403).json({ error: 'Cross-site request refused', code: 'bad_origin' })
  try {
    return res.status(200).json(await stopImpersonation(req, res))
  } catch (e) {
    console.error('[impersonate] stop failed:', (e as Error)?.message || e)
    return res.status(500).json({ error: 'Could not end support access. Try again.' })
  }
}
