import type { NextApiRequest, NextApiResponse } from 'next'
import { requireCron } from '@/lib/security'
import { runCrmJobs } from '@/lib/crm/runner'

// POST /api/crm/reminders/run — cron only (x-cron-secret), every minute from
// netlify/functions/crm-reminders.mts: due task reminders (bell, push, email)
// and lead-score refreshes.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST' && req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  if (!requireCron(req, res)) return
  try {
    const budgetMs = Math.min(Math.max(parseInt(process.env.CRM_JOBS_BUDGET_MS || '', 10) || 8000, 3000), 25000)
    const result = await runCrmJobs({ budgetMs })
    return res.status(200).json({ ok: true, ...result })
  } catch (e) {
    console.error('[crm-jobs] error:', (e as Error)?.message)
    return res.status(500).json({ ok: false, error: 'CRM job run failed' })
  }
}
