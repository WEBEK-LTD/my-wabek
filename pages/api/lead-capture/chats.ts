import type { NextApiRequest, NextApiResponse } from 'next'
import { check, requireLeadCapture, sendError } from '@/lib/lead-capture/server'

/**
 * GET /api/lead-capture/chats?status=handed_off|open&limit=50
 *   → { sessions: [{ id, name, phone, email, question, status, handoff_code, page_url, utm, transcript, contact, created_at, handed_off_at }] }
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireLeadCapture(req, res, { feature: 'allow_chat_widget' })
  if (!ctx) return
  const { db, userId } = ctx
  const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit || '50'), 10) || 50))
  try {
    let q = db.from('chat_widget_sessions')
      .select('id, name, phone, email, question, status, handoff_code, page_url, utm, transcript, contact_id, created_at, handed_off_at, contacts(id, name, phone)')
      .eq('user_id', userId)
    const status = String(req.query.status || '')
    if (status === 'handed_off' || status === 'open') q = q.eq('status', status)
    const rows = (check(await q.order('created_at', { ascending: false }).limit(limit)) || []) as Record<string, unknown>[]
    return res.status(200).json({
      sessions: rows.map(({ contacts, ...r }) => ({ ...r, contact: contacts || null })),
    })
  } catch (e) {
    return sendError(res, e)
  }
}
