import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAuth } from '@/lib/auth'
import { authRateLimitAsync } from '@/lib/middleware'
import { bodyOf, govFail } from '@/lib/governance/server'
import { WsError, acceptInvite, homeAccountId, inviteByToken, type WsRole } from '@/lib/governance/workspaces'
import { audit } from '@/lib/governance/audit'

/**
 * GET  /api/governance/workspaces/accept?token → { invitation: { agency, invite_email, expires_at } }
 * POST /api/governance/workspaces/accept { token | id, role: admin|agent|viewer } → { link }
 * The signed-in account owner whose email the invitation names gives the agency access.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (!(await authRateLimitAsync(req, res))) return
  const user = await requireAuth(req, res)
  if (!user) return
  const home = homeAccountId(user)
  if (!home || user.ws) return res.status(403).json({ error: 'Only the account owner can accept, from their own workspace', code: 'owner_only' })
  const token = String((req.method === 'GET' ? req.query.token : bodyOf(req).token) || '')
  try {
    if (req.method === 'GET') {
      const found = await inviteByToken(token)
      if (!found) return res.status(404).json({ error: 'This invitation is invalid or has expired', code: 'invite_invalid' })
      return res.status(200).json({ invitation: { id: found.link.id, agency: found.link.agency, invite_email: found.link.invite_email, expires_at: found.link.expires_at } })
    }
    const b = bodyOf(req)
    const link = await acceptInvite(home, typeof b.id === 'string' && !token ? { id: b.id } : { token }, String(b.role || 'viewer') as WsRole)
    await audit(req, user, { action: 'accept', entity_type: 'workspace', entity_id: link.id, summary: `agency ${link.agency?.email || ''}: ${link.role}` })
    if (link.agency) await audit(req, user, link.agency.id, { action: 'accept', entity_type: 'workspace', entity_id: link.id, summary: `client ${link.client?.email || ''} accepted` })
    return res.status(200).json({ link })
  } catch (e) {
    if (e instanceof WsError) return res.status(e.status).json({ error: e.message, code: e.code })
    return govFail(res, 'workspaces.accept', e)
  }
}
