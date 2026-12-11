import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAuth } from '@/lib/auth'
import { bodyOf, govFail, isUuid } from '@/lib/governance/server'
import { WsError, switchWorkspace } from '@/lib/governance/workspaces'

// POST /api/governance/workspaces/switch { workspace_id: <client account id> | null (own workspace) } → { workspace }
// Replaces the session cookie (and X-Session-Token); the dashboard then reloads.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const user = await requireAuth(req, res)
  if (!user) return
  const target = bodyOf(req).workspace_id
  if (target !== null && target !== undefined && !isUuid(target)) return res.status(400).json({ error: 'Invalid workspace', code: 'invalid_workspace' })
  try {
    return res.status(200).json(await switchWorkspace(req, res, user, (target as string | null | undefined) || null))
  } catch (e) {
    if (e instanceof WsError) return res.status(e.status).json({ error: e.message, code: e.code })
    return govFail(res, 'workspaces.switch', e)
  }
}
