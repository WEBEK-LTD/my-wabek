import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAuth } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { RELEASE, shouldAnnounce } from '@/lib/whats-new/release'

// GET  → { show }   the "What's new" notice is still to be shown to this person
// POST → { ok }     they closed it: never again for this release, on any device
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const user = await requireAuth(req, res)
  if (!user) return
  // Support looking into an account neither sees the customer's notice nor closes it.
  if (user.impersonatedBy) return res.status(200).json(req.method === 'GET' ? { show: false } : { ok: true })
  const db = supabaseAdmin()
  const id = user.actualUserId || user.userId
  if (req.method === 'POST') {
    const { error } = await db.from('users').update({ whats_new_seen: RELEASE.id }).eq('id', id)
    if (error) { console.error('[whats-new] save failed:', error.message); return res.status(500).json({ error: 'Something went wrong. Try again.' }) }
    return res.status(200).json({ ok: true })
  }
  const { data, error } = await db.from('users').select('created_at, whats_new_seen').eq('id', id).maybeSingle()
  if (error) { console.error('[whats-new] read failed:', error.message); return res.status(200).json({ show: false }) }
  return res.status(200).json({ show: shouldAnnounce(data) })
}
