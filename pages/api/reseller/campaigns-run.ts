import { NextApiRequest, NextApiResponse } from 'next'
import { requireCron } from '@/lib/security'
import { runDueResellerCampaigns } from '@/lib/reseller-campaigns'

// Called every minute by netlify/functions/reseller-campaign-runner.mts:
//   POST /api/reseller/campaigns-run   header: x-cron-secret: <CRON_SECRET>
// Starts due scheduled reseller campaigns and continues unfinished ones
// (bounded batch per campaign, see lib/reseller-campaigns.ts).
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (!requireCron(req, res)) return
  const r = await runDueResellerCampaigns()
  return res.status(200).json({ ok: true, ...r })
}
