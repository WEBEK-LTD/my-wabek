import { NextApiRequest, NextApiResponse } from 'next'
import { requireMemberAccess } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { readOnlyGuard } from '@/lib/platform-growth/trial/server'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  // POST { action: 'use' }: the reply was inserted from the inbox composer —
  // anyone who may read quick replies may count a use.
  const isUse = req.method === 'POST' && req.body?.action === 'use'
  const user = await requireMemberAccess(req, res, 'quick_replies', isUse ? { write: false } : {})
  if (!user) return
  const db = supabaseAdmin()
  const { id } = req.query

  if (isUse) {
    if (typeof id !== 'string' || !id) return res.status(400).json({ error: 'Invalid id' })
    const { data: row } = await db.from('quick_replies').select('id, use_count').eq('id', id).eq('user_id', user.userId).maybeSingle()
    if (!row) return res.status(404).json({ error: 'Quick reply not found' })
    await db.from('quick_replies').update({ use_count: (row.use_count || 0) + 1 }).eq('id', id).eq('user_id', user.userId)
    return res.status(200).json({ success: true, use_count: (row.use_count || 0) + 1 })
  }

  if (req.method === 'PUT') {
    if (typeof id === 'string' && await readOnlyGuard(res, user.userId, 'quick_replies', id)) return // platform growth: over the Free limit after a trial
    const { title, message, shortcut, tags } = req.body || {}
    if (title !== undefined && (typeof title !== 'string' || !title || title.length > 200)) return res.status(400).json({ error: 'Invalid title' })
    if (message !== undefined && (typeof message !== 'string' || !message || message.length > 4096)) return res.status(400).json({ error: 'Invalid message' })
    if (shortcut !== undefined && shortcut !== null && (typeof shortcut !== 'string' || shortcut.length > 50)) return res.status(400).json({ error: 'Invalid shortcut' })
    if (tags !== undefined && (!Array.isArray(tags) || tags.some((t: unknown) => typeof t !== 'string'))) return res.status(400).json({ error: 'Invalid tags' })
    const { data, error } = await db.from('quick_replies').update({ title, message, shortcut, tags }).eq('id', id as string).eq('user_id', user.userId).select().single()
    if (error) {
      console.error('[quick-replies] db error:', error.message)
      return res.status(500).json({ error: 'Failed to update quick reply' })
    }
    return res.status(200).json({ reply: data })
  }

  if (req.method === 'DELETE') {
    const { error } = await db.from('quick_replies').delete().eq('id', id as string).eq('user_id', user.userId)
    if (error) {
      console.error('[quick-replies] db error:', error.message)
      return res.status(500).json({ error: 'Failed to delete quick reply', code: 'server_error' })
    }
    return res.status(200).json({ success: true })
  }

  return res.status(405).json({ error: 'Method not allowed' })
}
