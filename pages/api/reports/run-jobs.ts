import type { NextApiRequest, NextApiResponse } from 'next'
import { requireCron } from '@/lib/security'
import { runReportJobs } from '@/lib/reports/runner'

// POST /api/reports/run-jobs — cron only (x-cron-secret), every 15 minutes from
// netlify/functions/reports-runner.mts: weekly reports and morning briefs that are due.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (!requireCron(req, res)) return
  const results = await runReportJobs()
  return res.status(200).json({ ok: true, results })
}
