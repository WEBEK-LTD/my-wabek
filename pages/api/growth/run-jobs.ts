import type { NextApiRequest, NextApiResponse } from 'next'
import { requireCron } from '@/lib/security'
import { runGrowthJobs } from '@/lib/growth/runner'
import { continueAutoCampaign } from '@/lib/growth/auto-campaigns'

// POST /api/growth/run-jobs — cron only (x-cron-secret), every 5 minutes from
// netlify/functions/growth-runner.mts. With { campaign: <auto_campaigns.id> }:
// the next batch of that automatic campaign.
export const config = { maxDuration: 26 }

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (!requireCron(req, res)) return
  if (req.body?.campaign) {
    try {
      return res.status(200).json({ ok: true, result: await continueAutoCampaign(String(req.body.campaign)) })
    } catch (e) {
      console.error('[growth/run-jobs] automatic campaign:', (e as Error)?.message)
      return res.status(500).json({ error: 'Automatic campaign failed' })
    }
  }
  const results = await runGrowthJobs()
  return res.status(200).json({ ok: true, results })
}
