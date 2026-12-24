import { NextApiRequest, NextApiResponse } from 'next'
import { requireMemberAccess } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { getAllowedInstances } from '@/lib/inbox-access'
import { markConversationRead } from '@/lib/inbox-unread'
import { outOfScope } from '@/lib/governance/scope'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * POST { conversation_id } — the conversation was opened: its unread count
 * resets for everyone on the team (read marker, migration 047). Reading is
 * not a change to the conversation, so view-only inbox members may call it.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const user = await requireMemberAccess(req, res, 'inbox', { write: false })
  if (!user) return
  const db = supabaseAdmin()
  const id = req.body?.conversation_id
  if (typeof id !== 'string' || !UUID_RE.test(id)) return res.status(400).json({ error: 'conversation_id required', code: 'invalid_input' })

  const { data: conv } = await db.from('conversation_assignments').select('id, instance_id')
    .eq('id', id).eq('owner_id', user.userId).maybeSingle()
  if (!conv || await outOfScope(user, 'conversation', id)) return res.status(404).json({ error: 'Conversation not found' })
  const allowed = await getAllowedInstances(db, user.actualUserId || user.userId, user.userId)
  if (allowed && (!conv.instance_id || !allowed.includes(conv.instance_id))) {
    return res.status(403).json({ error: 'Access denied to this inbox' })
  }

  await markConversationRead(db, user.userId, { id })
  return res.status(200).json({ success: true })
}
