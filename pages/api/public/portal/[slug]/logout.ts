import type { NextApiRequest, NextApiResponse } from 'next'
import { clearSessionCookie, requirePortalSession, revokeSession, sendError } from '@/lib/portal/server'

/** POST /api/public/portal/:slug/logout — end this portal session. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ error: 'Method not allowed' }) }
  const ctx = await requirePortalSession(req, res)
  if (!ctx) return
  try {
    await revokeSession(ctx.db, ctx.scope.userId, ctx.sessionId)
    clearSessionCookie(res, String(req.query.slug || ''))
    return res.status(200).json({ ok: true })
  } catch (e) {
    return sendError(res, e)
  }
}
