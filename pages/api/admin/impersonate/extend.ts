import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAuth } from '@/lib/auth'
import { ImpError, extendImpersonation, sameOrigin } from '@/lib/impersonation/server'

/**
 * POST /api/admin/impersonate/extend → { ok, expires_at, can_extend }
 * From inside a support session: another 60 minutes, never past 4 h from the
 * start. Needs the admin's stored session (same browser) to still be valid.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'Method not allowed' })
  }
  res.setHeader('Cache-Control', 'no-store')
  if (!sameOrigin(req)) return res.status(403).json({ error: 'Cross-site request refused', code: 'bad_origin' })
  const user = await requireAuth(req, res)
  if (!user) return
  try {
    return res.status(200).json(await extendImpersonation(req, res, user))
  } catch (e) {
    if (e instanceof ImpError) return res.status(e.status).json({ error: e.message, code: e.code })
    console.error('[impersonate] extend failed:', (e as Error)?.message || e)
    return res.status(500).json({ error: 'Could not extend support access. Try again.' })
  }
}
