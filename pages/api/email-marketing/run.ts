import type { NextApiRequest, NextApiResponse } from 'next'
import { requireCron } from '@/lib/security'
import { runEmailMarketing } from '@/lib/email-marketing/runner'
import { kickCronRoute } from '@/lib/cron-kick'
import { watched } from '@/lib/job-watch'

// POST /api/email-marketing/run — cron only (x-cron-secret), every 5 minutes from
// netlify/functions/email-marketing-runner.mts: starts due campaigns and sends
// them through each account's own provider. A run that ends with emails still
// waiting starts the next one itself.
export const config = { maxDuration: 26 }

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (!requireCron(req, res)) return
  try {
    const results = await watched('email-marketing', () => runEmailMarketing())
    if (results.more && process.env.CAMPAIGN_SELF_CHAIN !== '0') await kickCronRoute('/api/email-marketing/run', {}, 1000)
    return res.status(200).json({ ok: true, results })
  } catch (e) {
    console.error('[email-marketing] run failed:', (e as Error)?.message)
    return res.status(500).json({ ok: false })
  }
}
