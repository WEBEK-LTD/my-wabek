import type { NextApiRequest, NextApiResponse } from 'next'
import { check, requireLeadCapture, sendError } from '@/lib/lead-capture/server'
import { newestAfter, nextAfter } from '@/lib/page-cursor'
import { applyContactAccess, innerContact, recordAccess } from '@/lib/governance/scope'

/**
 * GET /api/lead-capture/chats?status=handed_off|open&limit=50&before=<next_before of the answer before>
 *   → { next_before (null: that was all), sessions: [{ id, name, phone, email, question, status, handoff_code, page_url, utm, transcript, contact, created_at, handed_off_at }] }
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireLeadCapture(req, res, { feature: 'allow_chat_widget' })
  if (!ctx) return
  const { db, userId } = ctx
  const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit || '50'), 10) || 50))
  try {
    const access = await recordAccess(ctx.user)
    let q = applyContactAccess(db.from('chat_widget_sessions')
      .select(innerContact('id, name, phone, email, question, status, handoff_code, page_url, utm, transcript, contact_id, created_at, handed_off_at, contacts(id, name, phone)', access))
      .eq('user_id', userId), access)
    const status = String(req.query.status || '')
    if (status === 'handed_off' || status === 'open') q = q.eq('status', status)
    const rows = (check(await newestAfter(q, 'created_at', req.query.before).limit(limit)) || []) as unknown as Record<string, unknown>[]
    return res.status(200).json({
      next_before: nextAfter(rows, 'created_at', limit),
      sessions: rows.map(({ contacts, ...r }) => ({ ...r, contact: contacts || null })),
    })
  } catch (e) {
    return sendError(res, e)
  }
}
