import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAuth } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { levelAllows, effectivePermissions } from '@/lib/team-permissions'
import { revokeExtensionSession, sendError } from '@/lib/extension/server'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** DELETE /api/extension/sessions/:id — sign a paired browser out (own; any for owner / portal admins). */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'DELETE') { res.setHeader('Allow', 'DELETE'); return res.status(405).json({ error: 'Method not allowed' }) }
  const user = await requireAuth(req, res)
  if (!user) return
  const id = String(req.query.id || '')
  if (!UUID_RE.test(id)) return res.status(404).json({ error: 'Not found' })
  const manageAll = !user.actualUserId || user.memberRole === 'admin' ||
    levelAllows((user.memberPermissions || effectivePermissions(user.memberRole || 'viewer', null)).portal, 'edit')
  try {
    const ok = await revokeExtensionSession(supabaseAdmin(), user.userId, user.actualUserId || user.userId, id, manageAll)
    if (!ok) return res.status(404).json({ error: 'Not found' })
    return res.status(200).json({ ok: true })
  } catch (e) {
    return sendError(res, e)
  }
}
