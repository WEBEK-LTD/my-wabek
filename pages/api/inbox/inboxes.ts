import { NextApiRequest, NextApiResponse } from 'next'
import { requireMemberAccess } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { getAllowedInstances } from '@/lib/inbox-access'
import { unreadByInbox } from '@/lib/inbox-unread'
import { getLastInbox } from '@/lib/inbox-prefs'
import { recordAccess } from '@/lib/governance/scope'

/**
 * GET /api/inbox/inboxes — the connected numbers the signed-in person may use
 * in the inbox (also the numbers they may reply from), unread per number,
 * whether they may see "All inboxes", and their own last selected inbox.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).end()
  const user = await requireMemberAccess(req, res, 'inbox')
  if (!user) return
  res.setHeader('Cache-Control', 'no-store')
  const db = supabaseAdmin()

  const ownerId = user.userId
  const actingUserId = user.actualUserId || user.userId

  // Get all connected instances for this owner
  const { data: instances, error } = await db
    .from('whatsapp_instances')
    .select('id, phone_number, display_name, instance_type, type, status')
    .eq('user_id', ownerId)
    .in('status', ['connected', 'active'])
    .order('created_at', { ascending: true })

  if (error) {
    console.error('[inbox/inboxes] error:', error.message)
    return res.status(500).json({ error: 'Failed to load inboxes' })
  }

  // Team members limited to some numbers (Team → Inboxes) only get those.
  const allowedIds = await getAllowedInstances(db, actingUserId, ownerId)
  const accessible = (instances || []).filter(inst => !allowedIds || allowedIds.includes(inst.id))

  const unreadCounts = await unreadByInbox(db, ownerId, accessible.map(i => i.id), allowedIds, await recordAccess(user))

  const inboxes = accessible.map(inst => ({
    id: inst.id,
    name: inst.display_name || inst.phone_number,
    phone_number: inst.phone_number,
    type: inst.instance_type || inst.type,
    status: inst.status,
    unread: unreadCounts[inst.id] || 0,
  }))

  // "All Inboxes" for the owner and members not limited to some numbers.
  const canSeeAll = !allowedIds

  return res.status(200).json({
    inboxes,
    can_see_all: canSeeAll,
    total_unread: inboxes.reduce((s, i) => s + i.unread, 0),
    last_inbox_id: await getLastInbox(db, user),
  })
}
