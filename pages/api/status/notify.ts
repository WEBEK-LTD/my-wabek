import type { NextApiRequest, NextApiResponse } from 'next'
import { requireCron } from '@/lib/security'
import { kickCronRoute } from '@/lib/cron-kick'
import { runStatusMails } from '@/lib/status-notify'

// POST /api/status/notify — cron only (x-cron-secret): e-mails the status-page
// subscribers about incidents (lib/status-notify.ts). Started by a change of an
// incident and every 5 minutes by netlify/functions/status-mail-runner.mts.
// A run that ends with people still waiting starts the next one itself.
export const config = { maxDuration: 26 }

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (!requireCron(req, res)) return
  try {
    const results = await runStatusMails({ budgetMs: 15_000 })
    if (results.more && process.env.CAMPAIGN_SELF_CHAIN !== '0') await kickCronRoute('/api/status/notify', {}, 1000)
    return res.status(200).json({ ok: true, results })
  } catch (e) {
    console.error('[status/notify] run failed:', (e as Error)?.message)
    return res.status(500).json({ ok: false })
  }
}
