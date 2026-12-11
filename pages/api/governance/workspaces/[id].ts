import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAuth } from '@/lib/auth'
import { bodyOf, govFail, isUuid } from '@/lib/governance/server'
import { WsError, endLink, homeAccountId, setLinkRole, type WsRole } from '@/lib/governance/workspaces'
import { audit } from '@/lib/governance/audit'

// PUT    /api/governance/workspaces/:id { role }  — the client changes an agency's access level
// DELETE /api/governance/workspaces/:id           — either side ends the link / withdraws / declines
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'PUT' && req.method !== 'DELETE') return res.status(405).json({ error: 'Method not allowed' })
  const user = await requireAuth(req, res)
  if (!user) return
  const home = homeAccountId(user)
  if (!home || user.ws) return res.status(403).json({ error: 'Only the account owner can do this, from their own workspace', code: 'owner_only' })
  const id = req.query.id
  if (!isUuid(id)) return res.status(404).json({ error: 'Not found', code: 'not_found' })
  try {
    if (req.method === 'PUT') {
      const role = String(bodyOf(req).role || '') as WsRole
      await setLinkRole(home, id, role)
      await audit(req, user, { action: 'update', entity_type: 'workspace', entity_id: id, summary: `agency access: ${role}` })
      return res.status(200).json({ ok: true })
    }
    const row = await endLink(home, id)
    const other = row.agency_id === home ? row.client_id : row.agency_id
    await audit(req, user, { action: 'revoke', entity_type: 'workspace', entity_id: id })
    if (typeof other === 'string' && other) await audit(req, user, other, { action: 'revoke', entity_type: 'workspace', entity_id: id, summary: 'link ended by the other account' })
    return res.status(200).json({ ok: true })
  } catch (e) {
    if (e instanceof WsError) return res.status(e.status).json({ error: e.message, code: e.code })
    return govFail(res, 'workspaces.item', e)
  }
}
