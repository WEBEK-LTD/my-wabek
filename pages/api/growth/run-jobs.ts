import type { NextApiRequest, NextApiResponse } from 'next'
import { requireCron } from '@/lib/security'
import { runGrowthJobs } from '@/lib/growth/runner'

// POST /api/growth/run-jobs — cron only (x-cron-secret), every 5 minutes from
// netlify/functions/growth-runner.mts.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (!requireCron(req, res)) return
  const results = await runGrowthJobs()
  return res.status(200).json({ ok: true, results })
}
