import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAuth } from '@/lib/auth'
import { bodyOf, govFail, str } from '@/lib/governance/server'
import { WsError, createInvite, homeAccountId, workspaceState } from '@/lib/governance/workspaces'
import { audit } from '@/lib/governance/audit'

/**
 * GET  /api/governance/workspaces → { home, current, agency_enabled, max_workspaces, clients, agencies, invitations }
 *      Works from inside a client workspace too (the header switcher).
 *      Team members get { member: true } (agency mode is for account owners).
 * POST /api/governance/workspaces { email, label? } → { link, url, emailed }   (agency invites a client)
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const user = await requireAuth(req, res)
  if (!user) return
  const home = homeAccountId(user)
  if (!home) return res.status(200).json({ member: true })
  try {
    if (req.method === 'GET') {
      res.setHeader('Cache-Control', 'no-store')
      return res.status(200).json(await workspaceState(home, user.ws || home))
    }
    if (user.ws) return res.status(409).json({ error: 'Switch back to your own workspace first', code: 'in_client_workspace' })
    const b = bodyOf(req)
    const r = await createInvite(home, home, { email: String(b.email || ''), label: str(b.label, 80) })
    await audit(req, user, { action: 'invite', entity_type: 'workspace', entity_id: r.link.id, summary: r.link.invite_email })
    return res.status(201).json(r)
  } catch (e) {
    if (e instanceof WsError) return res.status(e.status).json({ error: e.message, code: e.code })
    return govFail(res, 'workspaces', e)
  }
}
