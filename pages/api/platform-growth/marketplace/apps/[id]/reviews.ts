import type { NextApiRequest, NextApiResponse } from 'next'
import { requireMemberAccess } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { requirePgFeature } from '@/lib/platform-growth/plan'
import { allowMethods } from '@/lib/platform-growth/http'
import { isValidRating } from '@/lib/platform-growth/marketplace/core'
import { MktError, listAppReviews, rateApp, sendMktError } from '@/lib/platform-growth/marketplace/server'

// GET  /api/platform-growth/marketplace/apps/<id>/reviews — latest reviews of an approved app
// POST { rating 1–5, comment? } — rate it (only accounts that installed the app)
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allowMethods(req, res, ['GET', 'POST'])) return
  const user = await requireMemberAccess(req, res, 'apps')
  if (!user) return
  if (!(await requirePgFeature(res, user.userId, 'allow_marketplace'))) return
  const db = supabaseAdmin()
  const id = String(req.query.id || '')
  try {
    if (req.method === 'GET') return res.status(200).json({ reviews: await listAppReviews(db, id) })
    const { rating, comment } = req.body || {}
    if (!isValidRating(rating)) throw new MktError(400, 'invalid_rating', 'Choose 1 to 5 stars')
    if (comment !== undefined && comment !== null && (typeof comment !== 'string' || comment.length > 1000)) throw new MktError(400, 'invalid_comment', 'Comment is too long')
    return res.status(200).json(await rateApp(db, user.userId, id, rating, comment || null))
  } catch (e) {
    return sendMktError(res, e)
  }
}
