import { NextApiRequest, NextApiResponse } from 'next'
import { requireCron } from '@/lib/security'
import { processDueBotJobs } from '@/lib/bot-jobs-runner'

// POST /api/automation/run-jobs — cron only (x-cron-secret), every minute from
// netlify/functions/bot-jobs-runner.mts. Runs scheduled bot steps: the rest
// of automation / chatbot flows after a "delay" node, and AI replies that did
// not fit in the inbound webhook's time budget.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST' && req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  if (!requireCron(req, res)) return
  try {
    // Stay inside the function timeout (Netlify: 10 s by default; raise
    // BOT_JOBS_BUDGET_MS only together with it).
    const budgetMs = Math.min(Math.max(parseInt(process.env.BOT_JOBS_BUDGET_MS || '', 10) || 8000, 3000), 25000)
    const result = await processDueBotJobs({ limit: 25, budgetMs })
    return res.status(200).json({ ok: true, ...result })
  } catch (e) {
    console.error('[run-jobs] error:', (e as Error)?.message)
    return res.status(500).json({ ok: false, error: 'Job run failed' })
  }
}
