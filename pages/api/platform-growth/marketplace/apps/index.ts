import type { NextApiRequest, NextApiResponse } from 'next'
import { requireMemberAccess } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { requirePgFeature } from '@/lib/platform-growth/plan'
import { allowMethods } from '@/lib/platform-growth/http'
import { MKT_CATEGORIES } from '@/lib/platform-growth/marketplace/core'
import { listAccountInstalls, listApprovedApps, sendMktError } from '@/lib/platform-growth/marketplace/server'

// GET /api/platform-growth/marketplace/apps?q=&category= — approved apps + what this account installed.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allowMethods(req, res, ['GET'])) return
  const user = await requireMemberAccess(req, res, 'apps')
  if (!user) return
  const plan = await requirePgFeature(res, user.userId, 'allow_marketplace')
  if (!plan) return
  try {
    const db = supabaseAdmin()
    const category = (MKT_CATEGORIES as readonly string[]).includes(String(req.query.category)) ? String(req.query.category) : undefined
    const q = typeof req.query.q === 'string' ? req.query.q.slice(0, 100) : undefined
    const [apps, mine] = await Promise.all([listApprovedApps(db, { q, category }), listAccountInstalls(db, user.userId)])
    return res.status(200).json({
      apps,
      installs: mine.installs,
      reviews: mine.reviews,
      installed_app_ids: mine.installed_app_ids,
      limit: plan.limits.max_marketplace_installs,
      used: mine.installs.filter(i => i.status === 'active').length,
    })
  } catch (e) {
    return sendMktError(res, e)
  }
}
