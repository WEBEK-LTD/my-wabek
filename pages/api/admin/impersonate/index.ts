import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAdmin, getTokenFromRequest, verifyToken } from '@/lib/auth'
import { ImpError, sameOrigin, startImpersonation } from '@/lib/impersonation/server'

/**
 * POST /api/admin/impersonate { userId, reason, ticket_id? }
 *   → { ok, redirect: '/dashboard', expires_at, account }
 * Platform admins only (not team members, not from inside a support session).
 * Opens the account owner's dashboard for 60 minutes (extendable to 4 h);
 * see lib/impersonation/server.ts.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'Method not allowed' })
  }
  res.setHeader('Cache-Control', 'no-store')
  if (!sameOrigin(req)) return res.status(403).json({ error: 'Cross-site request refused', code: 'bad_origin' })
  // Already in a support session: a clear answer instead of a generic 403.
  const raw = getTokenFromRequest(req)
  const peek = raw ? await verifyToken(raw) : null
  if (peek?.imp) return res.status(409).json({ error: 'You are already viewing an account. Return to admin first.', code: 'already_impersonating' })
  const admin = await requireAdmin(req, res)
  if (!admin) return
  const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body as Record<string, unknown> : {}
  try {
    return res.status(200).json(await startImpersonation(req, res, admin, body))
  } catch (e) {
    if (e instanceof ImpError) return res.status(e.status).json({ error: e.message, code: e.code })
    console.error('[impersonate] start failed:', (e as Error)?.message || e)
    return res.status(500).json({ error: 'Could not start support access. Try again.' })
  }
}
