import { NextApiRequest, NextApiResponse } from 'next'
import { requireCron } from '@/lib/security'
import { runHealthCron } from '@/lib/number-health/server/health'
import { runBudgetAlerts } from '@/lib/number-health/server/costs'

export const config = { maxDuration: 26 }

// POST /api/number-health/cron (x-cron-secret) — hourly from
// netlify/functions/number-health-runner.mts: Graph check of Cloud numbers,
// WhatsApp Web send-rate score, limit and budget alerts.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST' && req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  if (!requireCron(req, res)) return
  try {
    const health = await runHealthCron(150, 18_000)
    const budgetAlerts = await runBudgetAlerts()
    return res.status(200).json({ ok: true, ...health, budget_alerts: budgetAlerts })
  } catch (e) {
    console.error('[number-health/cron] failed:', (e as Error)?.message)
    return res.status(500).json({ error: 'Health check failed' })
  }
}
