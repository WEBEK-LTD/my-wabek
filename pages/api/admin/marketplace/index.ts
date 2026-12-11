import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAdmin } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { allowMethods } from '@/lib/platform-growth/http'
import { adminListApps, sendMktError } from '@/lib/platform-growth/marketplace/server'

const STATUSES = ['draft', 'in_review', 'approved', 'rejected', 'suspended']

// GET /api/admin/marketplace?status=in_review — apps for review (+ totals per status).
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allowMethods(req, res, ['GET'])) return
  const admin = await requireAdmin(req, res)
  if (!admin) return
  try {
    const status = STATUSES.includes(String(req.query.status)) ? String(req.query.status) : null
    return res.status(200).json(await adminListApps(supabaseAdmin(), status))
  } catch (e) {
    return sendMktError(res, e)
  }
}
