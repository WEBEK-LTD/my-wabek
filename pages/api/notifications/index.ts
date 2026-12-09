import { NextApiRequest, NextApiResponse } from 'next'
import { requireAuth } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Notifications of the signed-in PERSON: the account owner reads the
 * account's notifications; a team member only reads their own (e.g. their
 * login alerts) — never the owner's.
 *
 * GET    ?limit=20&before=<created_at ISO>[&unread=1]  → { notifications, unread_count, next_before }
 * PUT    { id } marks one read; {} / { action: 'mark_all_read' } marks all read
 * DELETE { id } deletes one; { all: true } deletes all
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const user = await requireAuth(req, res)
  if (!user) return
  const db = supabaseAdmin()
  const selfId = user.actualUserId || user.userId

  if (req.method === 'GET') {
    const limit = Math.min(Math.max(parseInt(String(req.query.limit ?? '20'), 10) || 20, 1), 100)
    const before = typeof req.query.before === 'string' && !Number.isNaN(Date.parse(req.query.before)) ? new Date(req.query.before).toISOString() : null

    let q = db.from('notifications').select('*').eq('user_id', selfId)
    if (before) q = q.lt('created_at', before)
    if (req.query.unread === '1') q = q.eq('is_read', false)
    const { data, error } = await q.order('created_at', { ascending: false }).limit(limit + 1)
    if (error) {
      console.error('[notifications] list failed:', error.message)
      return res.status(500).json({ error: 'Could not load notifications', code: 'load_failed' })
    }
    const rows = data || []
    const page = rows.slice(0, limit)

    const { count: unread } = await db.from('notifications')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', selfId).eq('is_read', false)

    return res.status(200).json({
      notifications: page,
      unread_count: typeof unread === 'number' ? unread : page.filter(n => !n.is_read).length,
      next_before: rows.length > limit ? page[page.length - 1]?.created_at || null : null,
    })
  }

  if (req.method === 'PUT') {
    // Mark one notification ({ id }) or all of them (no id) as read
    const id = typeof req.body?.id === 'string' ? req.body.id : null
    if (id && !UUID_RE.test(id)) return res.status(400).json({ error: 'Invalid id', code: 'invalid_input' })
    let q = db.from('notifications').update({ is_read: true }).eq('user_id', selfId).eq('is_read', false)
    if (id) q = q.eq('id', id)
    const { error } = await q
    if (error) {
      console.error('[notifications] mark read failed:', error.message)
      return res.status(500).json({ error: 'Could not update notifications', code: 'server_error' })
    }
    return res.status(200).json({ success: true })
  }

  if (req.method === 'DELETE') {
    const id = typeof req.body?.id === 'string' ? req.body.id : null
    const all = req.body?.all === true
    if (!id && !all) return res.status(400).json({ error: 'id required', code: 'invalid_input' })
    if (id && !UUID_RE.test(id)) return res.status(400).json({ error: 'Invalid id', code: 'invalid_input' })
    const { error } = id
      ? await db.from('notifications').delete().eq('id', id).eq('user_id', selfId)
      : await db.from('notifications').delete().eq('user_id', selfId)
    if (error) {
      console.error('[notifications] delete failed:', error.message)
      return res.status(500).json({ error: 'Could not delete notifications', code: 'server_error' })
    }
    return res.status(200).json({ success: true })
  }

  return res.status(405).json({ error: 'Method not allowed' })
}
