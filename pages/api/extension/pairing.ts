import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAuth } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { levelAllows, effectivePermissions } from '@/lib/team-permissions'
import { createPairingCode, extensionAccess, listSessions, NotMigrated, planLocked, sendError } from '@/lib/extension/server'

/**
 * Dashboard (or mobile app) session — pair a browser with the Chrome extension.
 * GET  → plan access + paired browsers (everyone's for the owner, team admins
 *        and members with edit on "Customer portal and Chrome extension"; own otherwise)
 * POST { label? } → a single-use pairing code valid for 10 minutes
 * Any team member may pair their own browser: the extension then acts with
 * that member's own permissions.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store')
  const user = await requireAuth(req, res)
  if (!user) return
  const ownerId = user.userId
  const actorId = user.actualUserId || user.userId
  const manageAll = !user.actualUserId || user.memberRole === 'admin' ||
    levelAllows((user.memberPermissions || effectivePermissions(user.memberRole || 'viewer', null)).portal, 'edit')
  const db = supabaseAdmin()
  try {
    const access = await extensionAccess(ownerId)
    if (req.method === 'GET') {
      try {
        const sessions = await listSessions(db, ownerId, actorId, manageAll)
        return res.status(200).json({ access, migrated: true, manage_all: manageAll, client_workspace: !!user.ws, sessions })
      } catch (e) {
        if (e instanceof NotMigrated) return res.status(200).json({ access, migrated: false, manage_all: manageAll, sessions: [] })
        throw e
      }
    }
    if (req.method === 'POST') {
      // The paired browser acts as a person of this account; someone of an agency working
      // in a client's workspace is not one, so their code would never be accepted.
      if (user.ws) return res.status(403).json({ error: 'A browser cannot be paired from inside a client workspace. Ask someone of the client\'s team to pair their own browser.', code: 'client_workspace' })
      if (!access.allowed) return planLocked(res)
      const label = String((req.body || {}).label || '').trim().slice(0, 80) || null
      const r = await createPairingCode(db, ownerId, actorId, label)
      if (!r.ok) return res.status(403).json({ error: 'All paired browsers of your plan are in use', code: 'device_limit', limit: r.limit })
      return res.status(201).json({ code: r.code, expires_at: r.expires_at })
    }
    res.setHeader('Allow', 'GET, POST')
    return res.status(405).json({ error: 'Method not allowed' })
  } catch (e) {
    return sendError(res, e)
  }
}
