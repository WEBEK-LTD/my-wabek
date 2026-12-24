import type { NextApiRequest, NextApiResponse } from 'next'
import { requireChannels, chDbError } from '@/lib/channels/plan'
import { kickSync, loadConnection, syncAccount } from '@/lib/google-reviews/server'

export const config = { maxDuration: 26 }

// POST /api/google-reviews/sync → { sync } — pull new reviews now (at most once a minute).
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireChannels(req, res, { area: 'channels', feature: 'allow_google_reviews', write: true })
  if (!ctx) return
  try {
    const conn = await loadConnection(ctx.db, ctx.ownerId)
    if (!conn?.refresh_token || !conn.location_name) return res.status(409).json({ error: 'Connect Google first', code: 'not_connected' })
    if (conn.last_synced_at && Date.now() - Date.parse(conn.last_synced_at) < 60_000) {
      return res.status(429).json({ error: 'Synced a moment ago', code: 'too_soon' })
    }
    const sync = await syncAccount(ctx.db, conn)
    if (!sync.ok) return res.status(sync.auth ? 409 : 502).json({ error: 'Sync failed', code: sync.auth ? 'google_auth' : 'google_error', sync })
    if (sync.more) await kickSync(ctx.ownerId)
    return res.status(200).json({ sync })
  } catch (e) {
    return chDbError(res, e, 'google-reviews sync')
  }
}
