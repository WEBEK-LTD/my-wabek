import type { NextApiRequest, NextApiResponse } from 'next'
import { requireChannels, chDbError } from '@/lib/channels/plan'
import { REPLY_MAX, v4LocationPath } from '@/lib/google-reviews/core'
import { GoogleAuthError, accessToken, deleteReply, googleErrText, putReply, reviewExists } from '@/lib/google-reviews/google'
import { loadConnection } from '@/lib/google-reviews/server'

// POST   /api/google-reviews/reply { id, comment } → publish / edit the public reply on Google
// DELETE /api/google-reviews/reply?id=              → remove the reply
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST' && req.method !== 'DELETE') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireChannels(req, res, { area: 'channels', feature: 'allow_google_reviews', write: true })
  if (!ctx) return
  const { db, ownerId } = ctx
  const id = String(req.method === 'DELETE' ? req.query.id : (req.body || {}).id || '')
  if (!/^[0-9a-f-]{36}$/i.test(id)) return res.status(400).json({ error: 'Invalid review', code: 'invalid_fields' })
  const comment = req.method === 'POST' ? String((req.body || {}).comment || '').trim() : ''
  if (req.method === 'POST' && (!comment || comment.length > REPLY_MAX)) return res.status(400).json({ error: 'Reply is empty or too long', code: 'invalid_reply' })
  try {
    const conn = await loadConnection(db, ownerId)
    const path = v4LocationPath(conn?.account_name, conn?.location_name)
    if (!conn?.refresh_token || !path) return res.status(409).json({ error: 'Connect Google first', code: 'not_connected' })
    const { data: review, error } = await db.from('google_reviews').select('id, review_id, location_name')
      .eq('id', id).eq('user_id', ownerId).maybeSingle()
    if (error) throw error
    if (!review || review.location_name !== conn.location_name) return res.status(404).json({ error: 'Review not found' })
    try {
      const token = await accessToken(conn)
      // 404: the review was deleted on Google (or, when deleting, only the reply).
      const gone = async (e: unknown) => {
        if ((e as { response?: { status?: number } })?.response?.status !== 404) throw e
        if (await reviewExists(token, path, review.review_id)) return false
        await db.from('google_reviews').update({ deleted_at: new Date().toISOString() }).eq('id', id)
        res.status(404).json({ error: 'This review is no longer on Google', code: 'review_gone' })
        return true
      }
      const now = new Date().toISOString()
      if (req.method === 'POST') {
        let r
        try { r = await putReply(token, path, review.review_id, comment) } catch (e) { if (await gone(e)) return; throw e }
        const { data, error: uErr } = await db.from('google_reviews').update({ reply: r.comment, reply_updated_at: r.updateTime || now, replied_by: ctx.actorId, updated_at: now })
          .eq('id', id).select('id, reply, reply_updated_at').single()
        if (uErr) throw uErr
        return res.status(200).json({ review: data })
      }
      try { await deleteReply(token, path, review.review_id) } catch (e) { if (await gone(e)) return }
      await db.from('google_reviews').update({ reply: null, reply_updated_at: null, replied_by: null, updated_at: now }).eq('id', id)
      return res.status(200).json({ ok: true })
    } catch (e) {
      if (e instanceof GoogleAuthError) return res.status(409).json({ error: 'Google access was revoked, connect again', code: 'google_auth' })
      if ((e as { response?: unknown }).response) {
        console.error('[google-reviews] reply failed:', googleErrText(e))
        return res.status(502).json({ error: 'Google refused the reply', code: 'google_error' })
      }
      throw e
    }
  } catch (e) {
    return chDbError(res, e, 'google-reviews reply')
  }
}
