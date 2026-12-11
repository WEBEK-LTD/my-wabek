import type { NextApiRequest, NextApiResponse } from 'next'
import { requireChannels, chDbError } from '@/lib/channels/plan'
import { revokeGrant } from '@/lib/google-reviews/google'
import { loadConnection } from '@/lib/google-reviews/server'

// POST /api/google-reviews/disconnect — revoke Google's grant and forget the location.
// Stored reviews stay (history); they are removed with { purge: true }.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireChannels(req, res, { area: 'channels', feature: 'allow_google_reviews', write: true })
  if (!ctx) return
  try {
    const conn = await loadConnection(ctx.db, ctx.ownerId)
    if (conn) await revokeGrant(conn)
    if ((req.body || {}).purge === true) await ctx.db.from('google_reviews').delete().eq('user_id', ctx.ownerId)
    const { error } = await ctx.db.from('google_review_connections').delete().eq('user_id', ctx.ownerId)
    if (error) throw error
    return res.status(200).json({ ok: true })
  } catch (e) {
    return chDbError(res, e, 'google-reviews disconnect')
  }
}
