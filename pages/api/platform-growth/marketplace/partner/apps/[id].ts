import type { NextApiRequest, NextApiResponse } from 'next'
import { requireOwnerOrRole } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { getClientIp, logAction } from '@/lib/middleware'
import { allowMethods } from '@/lib/platform-growth/http'
import {
  MktError, deletePartnerApp, isApprovedPartner, rotatePartnerSecret, savePartnerApp, sendMktError, submitPartnerApp,
} from '@/lib/platform-growth/marketplace/server'

// PUT    { manifest }                 → update (an approved app goes back to review)
// POST   { action: 'submit' }         → send for review
// POST   { action: 'rotate_secret' }  → new webhook signing secret (shown once)
// DELETE                              → delete a draft that was never listed or installed
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allowMethods(req, res, ['PUT', 'POST', 'DELETE'])) return
  const user = await requireOwnerOrRole(req, res, ['admin'])
  if (!user) return
  const db = supabaseAdmin()
  const id = String(req.query.id || '')
  try {
    if (!(await isApprovedPartner(db, user.userId))) throw new MktError(403, 'not_partner', 'Only approved partners can publish apps')
    const log = (action: string) => logAction({ userId: user.userId, action, resource: 'marketplace_app', resourceId: id, ipAddress: getClientIp(req) })
    if (req.method === 'PUT') {
      const out = await savePartnerApp(db, user.userId, req.body?.manifest, id)
      await log('marketplace_app_update')
      return res.status(200).json(out)
    }
    if (req.method === 'DELETE') {
      await deletePartnerApp(db, user.userId, id)
      await log('marketplace_app_delete')
      return res.status(200).json({ ok: true })
    }
    const action = String(req.body?.action || '')
    if (action === 'submit') {
      const app = await submitPartnerApp(db, user.userId, id)
      await log('marketplace_app_submit')
      return res.status(200).json({ app })
    }
    if (action === 'rotate_secret') {
      const webhook_secret = await rotatePartnerSecret(db, user.userId, id)
      await log('marketplace_app_rotate_secret')
      return res.status(200).json({ webhook_secret })
    }
    throw new MktError(400, 'invalid_action', 'Unknown action')
  } catch (e) {
    return sendMktError(res, e)
  }
}
