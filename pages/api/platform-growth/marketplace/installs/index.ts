import type { NextApiRequest, NextApiResponse } from 'next'
import { requireMemberAccess } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { getClientIp, logAction } from '@/lib/middleware'
import { appBaseUrl } from '@/lib/email'
import { requirePgFeature } from '@/lib/platform-growth/plan'
import { allowMethods } from '@/lib/platform-growth/http'
import { MktError, installApp, listAccountInstalls, sendMktError } from '@/lib/platform-growth/marketplace/server'

// GET  /api/platform-growth/marketplace/installs — this account's installed apps
// POST { app_id, scopes } — install (scopes = exactly what the consent screen showed).
//   Free app → { install_id, status: 'active' }; paid → { checkout_url }.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allowMethods(req, res, ['GET', 'POST'])) return
  const user = await requireMemberAccess(req, res, 'apps')
  if (!user) return
  if (!(await requirePgFeature(res, user.userId, 'allow_marketplace'))) return
  const db = supabaseAdmin()
  try {
    if (req.method === 'GET') return res.status(200).json(await listAccountInstalls(db, user.userId))
    const appId = String(req.body?.app_id || '')
    if (!appId) throw new MktError(400, 'app_required', 'app_id is required')
    const out = await installApp(db, { userId: user.userId, actorId: user.actualUserId || user.userId }, appId, req.body?.scopes, `${appBaseUrl()}/dashboard/marketplace`)
    await logAction({ userId: user.userId, action: 'marketplace_install', resource: 'marketplace_app', resourceId: appId, details: { status: out.status, by: user.actualUserId || user.userId }, ipAddress: getClientIp(req) })
    return res.status(201).json(out)
  } catch (e) {
    return sendMktError(res, e)
  }
}
