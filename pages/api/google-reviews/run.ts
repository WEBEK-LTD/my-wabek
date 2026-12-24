import type { NextApiRequest, NextApiResponse } from 'next'
import { requireCron } from '@/lib/security'
import { runGoogleReviewsSync } from '@/lib/google-reviews/server'

export const config = { maxDuration: 26 }

// POST /api/google-reviews/run — cron only (x-cron-secret), every 30 minutes from
// netlify/functions/google-reviews-runner.mts. { user_id } goes on with that account's import.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (!requireCron(req, res)) return
  const results = await runGoogleReviewsSync(undefined, typeof req.body?.user_id === 'string' ? req.body.user_id : undefined)
  return res.status(200).json({ ok: true, results })
}
