import type { NextApiRequest, NextApiResponse } from 'next'
import { readWrite, v1DbError, v1EmailMarketing } from '@/lib/email-marketing/api-v1'
import { pageParams, pagination, stringList } from '@/lib/email-marketing/api-v1-core'
import { normEmail } from '@/lib/channels/email-transport'

const REASONS = ['unsubscribed', 'bounced', 'complained', 'manual']

// Email marketing suppression list (addresses that never receive marketing email).
// GET    ?reason=&email=&page=&limit= → { suppressions, pagination }                contacts:read
// POST   { emails: string[] | "a@x.com, b@y.com" (≤ 1,000), note? } → { added, already, invalid } contacts:write
// DELETE ?email= (or body { email }) → removes the address; it may receive campaigns again  contacts:write
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const g = await v1EmailMarketing(req, res, { methods: ['GET', 'POST', 'DELETE'], permission: readWrite })
  if (!g) return
  const { db, ownerId } = g
  try {
    if (req.method === 'GET') {
      const { page, limit } = pageParams(req.query)
      const reason = typeof req.query.reason === 'string' && REASONS.includes(req.query.reason) ? req.query.reason : null
      const email = typeof req.query.email === 'string' ? normEmail(req.query.email) : null
      let q = db.from('email_mkt_suppressions').select('email, reason, note, campaign_id, created_at', { count: 'exact' }).eq('user_id', ownerId)
      if (reason) q = q.eq('reason', reason)
      if (email) q = q.eq('email', email)
      const { data, count, error } = await q.order('created_at', { ascending: false }).range((page - 1) * limit, page * limit - 1)
      if (error) throw error
      return res.status(200).json({ suppressions: data || [], pagination: pagination(page, limit, count || 0) })
    }
    if (req.method === 'DELETE') {
      const email = normEmail(req.query.email ?? g.body.email)
      if (!email) return res.status(400).json({ error: 'email required', code: 'invalid_email' })
      const { data, error } = await db.from('email_mkt_suppressions').delete().eq('user_id', ownerId).eq('email', email).select('id')
      if (error) throw error
      return res.status(200).json({ success: true, removed: (data || []).length })
    }
    const list = stringList(g.body.emails ?? g.body.email, 1000, 254)
    if (!list.length) return res.status(400).json({ error: 'emails required', code: 'invalid_email' })
    const valid = Array.from(new Set(list.map(normEmail).filter((x): x is string => !!x)))
    const note = typeof g.body.note === 'string' && g.body.note.trim() ? g.body.note.trim().slice(0, 200) : null
    let added = 0
    if (valid.length) {
      // An address already on the list keeps its reason (first cause wins), like the dashboard.
      const { data, error } = await db.from('email_mkt_suppressions').upsert(
        valid.map(email => ({ user_id: ownerId, email, reason: 'manual', note })),
        { onConflict: 'user_id,email', ignoreDuplicates: true }).select('email')
      if (error) throw error
      added = (data || []).length
    }
    return res.status(200).json({ success: true, added, already: valid.length - added, invalid: list.length - valid.length })
  } catch (e) { return v1DbError(res, e, 'suppressions') }
}
