import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAdmin } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { getClientIp, logAction } from '@/lib/middleware'
import { allowMethods } from '@/lib/platform-growth/http'
import { MktError, adminDecide, adminSandboxPing, adminSaveChecklist, sendMktError } from '@/lib/platform-growth/marketplace/server'

// PATCH { checklist, revenue_share_pct? }                       → save the review checklist
// POST  { action: 'ping' }                                       → signed sandbox `app.ping` to the install webhook
// POST  { action: 'approve' | 'reject' | 'suspend' | 'reinstate', note? }
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allowMethods(req, res, ['PATCH', 'POST'])) return
  const admin = await requireAdmin(req, res)
  if (!admin) return
  const db = supabaseAdmin()
  const id = String(req.query.id || '')
  try {
    if (req.method === 'PATCH') return res.status(200).json({ app: await adminSaveChecklist(db, id, req.body?.checklist, req.body?.revenue_share_pct) })
    const action = String(req.body?.action || '')
    if (action === 'ping') return res.status(200).json({ result: await adminSandboxPing(db, id) })
    if (!['approve', 'reject', 'suspend', 'reinstate'].includes(action)) throw new MktError(400, 'invalid_action', 'Unknown action')
    const note = typeof req.body?.note === 'string' ? req.body.note : null
    const app = await adminDecide(db, admin.userId, id, action as 'approve', note)
    await logAction({ userId: admin.userId, action: `admin_marketplace_${action}`, resource: 'marketplace_app', resourceId: id, details: { note }, ipAddress: getClientIp(req) })
    return res.status(200).json({ app })
  } catch (e) {
    return sendMktError(res, e)
  }
}
