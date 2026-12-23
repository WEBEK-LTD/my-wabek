import type { NextApiRequest, NextApiResponse } from 'next'
import { requireCron } from '@/lib/security'
import { runEmailMarketing } from '@/lib/email-marketing/server'
import { watched } from '@/lib/job-watch'

// POST /api/email-marketing/run — cron only (x-cron-secret), every 5 minutes from
// netlify/functions/email-marketing-runner.mts: starts due campaigns and sends
// the next batch of each campaign through the account's own provider.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (!requireCron(req, res)) return
  try {
    const results = await watched('email-marketing', () => runEmailMarketing())
    return res.status(200).json({ ok: true, results })
  } catch (e) {
    console.error('[email-marketing] run failed:', (e as Error)?.message)
    return res.status(500).json({ ok: false })
  }
}
