import type { NextApiRequest, NextApiResponse } from 'next'
import { requireCron } from '@/lib/security'
import { runCrmAutomationJobs } from '@/lib/crm-automation/cron'

// POST /api/crm/automation/cron — every minute from
// netlify/functions/crm-automation-runner.mts. Auth: x-cron-secret header.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (!requireCron(req, res)) return
  try {
    const budgetMs = Math.min(Math.max(parseInt(process.env.CRM_AUTOMATION_BUDGET_MS || '', 10) || 8000, 3000), 25000)
    const out = await runCrmAutomationJobs({ budgetMs })
    return res.status(200).json({ ok: true, ...out })
  } catch (e) {
    console.error('[crm-automation] cron error:', (e as Error)?.message)
    return res.status(500).json({ ok: false, error: 'Run failed' })
  }
}
