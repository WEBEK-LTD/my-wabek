import type { NextApiRequest, NextApiResponse } from 'next'
import { requireMemberAccess } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { getClientIp, logAction } from '@/lib/middleware'
import { allowMethods } from '@/lib/platform-growth/http'
import { sendMktError, uninstallApp } from '@/lib/platform-growth/marketplace/server'

// DELETE /api/platform-growth/marketplace/installs/<id> — uninstall: the app's API key stops working at once.
// Allowed without the plan feature, so an account that downgraded can still remove apps.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allowMethods(req, res, ['DELETE'])) return
  const user = await requireMemberAccess(req, res, 'apps')
  if (!user) return
  const id = String(req.query.id || '')
  try {
    await uninstallApp(supabaseAdmin(), { userId: user.userId, actorId: user.actualUserId || user.userId }, id)
    await logAction({ userId: user.userId, action: 'marketplace_uninstall', resource: 'marketplace_install', resourceId: id, details: { by: user.actualUserId || user.userId }, ipAddress: getClientIp(req) })
    return res.status(200).json({ ok: true })
  } catch (e) {
    return sendMktError(res, e)
  }
}
