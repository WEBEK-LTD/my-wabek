import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { clientMeta, portalBySlug, sendError, setSessionCookie, verifyCode } from '@/lib/portal/server'

/** POST /api/public/portal/:slug/verify { phone, code } — sign in; sets an HttpOnly cookie scoped to this portal. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store')
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ error: 'Method not allowed' }) }
  try {
    const db = supabaseAdmin()
    const slug = String(req.query.slug || '')
    const portal = await portalBySlug(db, slug)
    if (!portal) return res.status(404).json({ error: 'Not found' })
    const b = (req.body || {}) as Record<string, unknown>
    const r = await verifyCode(db, portal, String(b.phone || ''), String(b.code || ''), clientMeta(req))
    if (!r.ok) {
      if (r.retryAfter) res.setHeader('Retry-After', String(r.retryAfter))
      return res.status(r.status).json({ error: r.code, code: r.code, attempts_left: r.attemptsLeft ?? null, retry_after: r.retryAfter ?? null })
    }
    setSessionCookie(res, slug, r.token, r.maxAge)
    return res.status(200).json({ ok: true })
  } catch (e) {
    return sendError(res, e)
  }
}
