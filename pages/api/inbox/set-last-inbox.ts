import { NextApiRequest, NextApiResponse } from 'next'
import { requireMemberAccess } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { getAllowedInstances, canUseInstance } from '@/lib/inbox-access'
import { setLastInbox } from '@/lib/inbox-prefs'

/**
 * POST { inbox_id } — remember the signed-in person's own last inbox
 * (a personal preference: view-only inbox members may save it too; it is
 * never written over the owner's or another member's choice).
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).end()
  const user = await requireMemberAccess(req, res, 'inbox', { write: false })
  if (!user) return
  const db = supabaseAdmin()

  const inboxId = req.body?.inbox_id || null  // null = "All Inboxes"
  if (inboxId !== null) {
    const allowed = await getAllowedInstances(db, user.actualUserId || user.userId, user.userId)
    if (typeof inboxId !== 'string' || !(await canUseInstance(db, user.userId, inboxId, allowed))) {
      return res.status(400).json({ error: 'Invalid inbox' })
    }
  }

  await setLastInbox(db, user, inboxId)
  return res.status(200).json({ ok: true })
}
