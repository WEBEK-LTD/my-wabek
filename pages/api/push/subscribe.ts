import { NextApiRequest, NextApiResponse } from 'next'
import { requireAuth } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'

/** Browsers one person can have; the ones not seen for longest make room. */
const MAX_BROWSERS = 20

/**
 * Browser notifications of the signed-in person, one row per browser (its push
 * endpoint). A browser someone else used before belongs to the person now
 * signed in.
 *
 * POST   { subscription }  saves this browser
 * DELETE { endpoint? }     removes this browser (without it: all of the person)
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST' && req.method !== 'DELETE') return res.status(405).json({ error: 'Method not allowed' })
  const user = await requireAuth(req, res)
  if (!user) return
  const db = supabaseAdmin()
  // A team member keeps their own rows, apart from the owner's.
  const selfId = user.actualUserId || user.userId

  if (req.method === 'DELETE') {
    let q = db.from('push_subscriptions').delete().eq('user_id', selfId)
    if (typeof req.body?.endpoint === 'string') q = q.eq('endpoint', req.body.endpoint)
    const { error } = await q
    if (error) {
      console.error('[push] unsubscribe failed:', error.message)
      return res.status(500).json({ error: 'Could not turn notifications off', code: 'save_failed' })
    }
    return res.status(200).json({ success: true })
  }

  const { subscription } = req.body || {}
  if (!subscription || typeof subscription !== 'object') return res.status(400).json({ error: 'subscription required', code: 'invalid_input' })
  // Must look like a Web Push subscription with an https push-service endpoint
  let endpoint = ''
  try { const u = new URL(String(subscription.endpoint)); if (u.protocol === 'https:') endpoint = String(subscription.endpoint) } catch {}
  const serialized = JSON.stringify(subscription)
  if (!endpoint || typeof subscription.keys?.p256dh !== 'string' || typeof subscription.keys?.auth !== 'string' || serialized.length > 4096) {
    return res.status(400).json({ error: 'Invalid subscription', code: 'invalid_input' })
  }
  const { error } = await db.from('push_subscriptions').upsert({
    user_id: selfId, endpoint, subscription: serialized, updated_at: new Date().toISOString(),
  }, { onConflict: 'endpoint' })
  if (error) {
    console.error('[push] subscribe failed:', error.message)
    return res.status(500).json({ error: 'Could not turn notifications on', code: 'save_failed' })
  }
  const { data: old } = await db.from('push_subscriptions').select('id').eq('user_id', selfId).order('updated_at', { ascending: false }).range(MAX_BROWSERS, MAX_BROWSERS + 200)
  if (old?.length) await db.from('push_subscriptions').delete().in('id', old.map(r => r.id))
  return res.status(200).json({ success: true })
}
