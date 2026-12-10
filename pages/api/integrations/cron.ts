import type { NextApiRequest, NextApiResponse } from 'next'
import { requireCron } from '@/lib/security'
import { isMissingDbObject } from '@/lib/db-compat'
import { runIntegrationsCron } from '@/lib/integrations/engine'

// POST /api/integrations/cron — cron only (x-cron-secret), every 10 minutes from
// netlify/functions/integrations-runner.mts: abandoned-cart reminders, carrier
// tracking polls, invoice payment status, Trendyol / Foodics order polling and
// Odoo / Zoho CRM two-way sync.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST' && req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  if (!requireCron(req, res)) return
  try {
    const budget = Math.min(Math.max(parseInt(process.env.INTEGRATIONS_CRON_BUDGET_MS || '', 10) || 20000, 5000), 25000)
    return res.status(200).json({ ok: true, ...(await runIntegrationsCron(budget)) })
  } catch (e) {
    if (isMissingDbObject(e)) return res.status(200).json({ ok: true, skipped: 'not_migrated' })
    console.error('[integrations cron]', (e as Error)?.message)
    return res.status(500).json({ ok: false, error: 'Run failed' })
  }
}
