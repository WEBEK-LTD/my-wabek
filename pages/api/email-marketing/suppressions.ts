import type { NextApiRequest, NextApiResponse } from 'next'
import { chDbError, requireChannels } from '@/lib/channels/plan'
import { normEmail } from '@/lib/channels/email-transport'
import { escapeFilterValue } from '@/lib/security'
import { chunks } from '@/lib/contacts-query'

const REASONS = ['unsubscribed', 'bounced', 'complained', 'manual']

/**
 * GET    ?q=&reason=&page= → { suppressions, total, page, has_more } (50 / page)
 * POST   { emails: string[] | string (one per line / comma separated), note? } → { added, invalid }
 * DELETE ?email= → removes the address (it may receive campaigns again)
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!['GET', 'POST', 'DELETE'].includes(String(req.method))) return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireChannels(req, res, { area: 'email_marketing', feature: 'allow_email_marketing' })
  if (!ctx) return
  const { db, ownerId } = ctx
  try {
    if (req.method === 'GET') {
      const page = Math.min(Math.max(parseInt(String(req.query.page || '1'), 10) || 1, 1), 5000)
      const q = typeof req.query.q === 'string' ? escapeFilterValue(req.query.q.trim().toLowerCase()).slice(0, 100) : ''
      const reason = typeof req.query.reason === 'string' && REASONS.includes(req.query.reason) ? req.query.reason : null
      let query = db.from('email_mkt_suppressions').select('id, email, reason, note, campaign_id, created_at', { count: 'exact' }).eq('user_id', ownerId)
      if (q) query = query.ilike('email', `%${q}%`)
      if (reason) query = query.eq('reason', reason)
      const { data, error, count } = await query.order('created_at', { ascending: false }).order('id').range((page - 1) * 50, page * 50 - 1)
      if (error) throw error
      return res.status(200).json({ suppressions: data || [], total: count || 0, page, has_more: (count || 0) > page * 50 })
    }
    if (req.method === 'DELETE') {
      const email = normEmail(req.query.email)
      if (!email) return res.status(400).json({ error: 'email required', code: 'invalid_email' })
      const { error } = await db.from('email_mkt_suppressions').delete().eq('user_id', ownerId).eq('email', email)
      if (error) throw error
      return res.status(200).json({ ok: true })
    }
    const b = (req.body || {}) as Record<string, unknown>
    const raw = Array.isArray(b.emails) ? b.emails.map(String) : typeof b.emails === 'string' ? b.emails.split(/[\s,;]+/) : []
    const list = raw.map(x => x.trim()).filter(Boolean).slice(0, 5000)
    const valid = Array.from(new Set(list.map(normEmail).filter((x): x is string => !!x)))
    const note = typeof b.note === 'string' && b.note.trim() ? b.note.trim().slice(0, 200) : null
    for (let i = 0; i < valid.length; i += 500) {
      const { error } = await db.from('email_mkt_suppressions').upsert(
        valid.slice(i, i + 500).map(email => ({ user_id: ownerId, email, reason: 'manual', note })),
        { onConflict: 'user_id,email', ignoreDuplicates: true })
      if (error) throw error
      // Somebody who unsubscribed could come back on their own; not any more once the business has blocked them.
      for (const part of chunks(valid.slice(i, i + 500), 100)) {
        const { error: uErr } = await db.from('email_mkt_suppressions').update({ reason: 'manual', ...(note ? { note } : {}) }).eq('user_id', ownerId).eq('reason', 'unsubscribed').in('email', part)
        if (uErr) throw uErr
      }
    }
    return res.status(200).json({ added: valid.length, invalid: list.length - valid.length })
  } catch (e) { return chDbError(res, e, 'suppressions') }
}
