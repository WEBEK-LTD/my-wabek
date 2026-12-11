import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAdmin } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { getClientIp, logAction } from '@/lib/middleware'
import { allowMethods } from '@/lib/platform-growth/http'
import { adminMarkRevenuePaid, adminRevenue, sendMktError } from '@/lib/platform-growth/marketplace/server'

// GET  → revenue-share ledger of paid apps
// POST { ids, reference? } → mark the partner share as paid (manual payout done outside WABEK)
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allowMethods(req, res, ['GET', 'POST'])) return
  const admin = await requireAdmin(req, res)
  if (!admin) return
  const db = supabaseAdmin()
  try {
    if (req.method === 'GET') return res.status(200).json({ rows: await adminRevenue(db) })
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(String) : []
    const reference = typeof req.body?.reference === 'string' ? req.body.reference : null
    const updated = await adminMarkRevenuePaid(db, ids, reference)
    await logAction({ userId: admin.userId, action: 'admin_marketplace_revenue_paid', resource: 'marketplace_revenue', details: { ids, reference }, ipAddress: getClientIp(req) })
    return res.status(200).json({ updated })
  } catch (e) {
    return sendMktError(res, e)
  }
}
