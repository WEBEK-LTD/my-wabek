import type { NextApiRequest, NextApiResponse } from 'next'
import { requireOwnerOrRole } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { getClientIp, logAction } from '@/lib/middleware'
import { allowMethods } from '@/lib/platform-growth/http'
import { MktError, isApprovedPartner, listPartnerApps, savePartnerApp, sendMktError } from '@/lib/platform-growth/marketplace/server'

// Partner side (approved resellers; owner or team admin).
// GET  → { partner, apps, revenue }   (partner false → the page explains how to become one)
// POST { manifest } → { app, webhook_secret (shown once) }
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allowMethods(req, res, ['GET', 'POST'])) return
  const user = await requireOwnerOrRole(req, res, ['admin'])
  if (!user) return
  const db = supabaseAdmin()
  try {
    const partner = await isApprovedPartner(db, user.userId)
    if (req.method === 'GET') {
      if (!partner) return res.status(200).json({ partner: false, apps: [], revenue: [] })
      return res.status(200).json({ partner: true, ...(await listPartnerApps(db, user.userId)) })
    }
    if (!partner) throw new MktError(403, 'not_partner', 'Only approved partners can publish apps')
    const out = await savePartnerApp(db, user.userId, req.body?.manifest)
    await logAction({ userId: user.userId, action: 'marketplace_app_create', resource: 'marketplace_app', resourceId: out.app.id, ipAddress: getClientIp(req) })
    return res.status(201).json(out)
  } catch (e) {
    return sendMktError(res, e)
  }
}
