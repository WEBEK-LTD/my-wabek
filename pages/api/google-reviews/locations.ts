import type { NextApiRequest, NextApiResponse } from 'next'
import { requireChannels, chDbError } from '@/lib/channels/plan'
import { GoogleAuthError, accessToken, googleErrText, listLocations } from '@/lib/google-reviews/google'
import { kickSync, loadConnection, syncAccount } from '@/lib/google-reviews/server'

// GET  /api/google-reviews/locations → { locations: [{ account, account_label, name, title, address }] }
// POST /api/google-reviews/locations { account, location } → choose the location; its reviews are imported in the background
export const config = { maxDuration: 26 }

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireChannels(req, res, { area: 'channels', feature: 'allow_google_reviews', write: req.method !== 'GET' })
  if (!ctx) return
  const { db, ownerId } = ctx
  try {
    const conn = await loadConnection(db, ownerId)
    if (!conn?.refresh_token) return res.status(409).json({ error: 'Connect Google first', code: 'not_connected' })
    let locations
    try {
      locations = await listLocations(await accessToken(conn))
    } catch (e) {
      if (e instanceof GoogleAuthError) return res.status(409).json({ error: 'Google access was revoked, connect again', code: 'google_auth' })
      console.error('[google-reviews] locations failed:', googleErrText(e))
      return res.status(502).json({ error: 'Google did not answer', code: 'google_error' })
    }
    if (req.method === 'GET') {
      return res.status(200).json({ locations: locations.map(l => ({ account: l.account, account_label: l.account_label, name: l.name, title: l.title, address: l.address })) })
    }
    if (req.method === 'POST') {
      const { account, location } = (req.body || {}) as { account?: unknown; location?: unknown }
      const pick = locations.find(l => l.account === account && l.name === location)
      if (!pick) return res.status(400).json({ error: 'Unknown location', code: 'invalid_location' })
      const changed = pick.name !== conn.location_name
      const { data, error } = await db.from('google_review_connections').update({
        account_name: pick.account, location_name: pick.name, location_title: pick.title.slice(0, 200), location_address: pick.address,
        review_url: pick.review_url, maps_url: pick.maps_url,
        ...(changed ? { initial_sync_done: false, last_synced_at: null, last_success_at: null, pass_started_at: null, pass_token: null, last_pass_at: null, total_review_count: null, average_rating: null } : {}),
        last_sync_error: null, updated_at: new Date().toISOString(),
      }).eq('user_id', ownerId).select('*').single()
      if (error) throw error
      // In a request of its own (thousands of reviews take minutes); here only when that cannot be started.
      if (!(await kickSync(ownerId))) await syncAccount(db, data as never)
      return res.status(200).json({ ok: true })
    }
    return res.status(405).json({ error: 'Method not allowed' })
  } catch (e) {
    return chDbError(res, e, 'google-reviews locations')
  }
}
