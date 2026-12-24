import type { NextApiRequest, NextApiResponse } from 'next'
import { requireCron } from '@/lib/security'
import { isMissingDbObject } from '@/lib/db-compat'
import { runFileJobs } from '@/lib/channels/files'

export const config = { maxDuration: 26 }

// POST /api/channels/files — files of Instagram, Messenger, Telegram and SMS messages that did not
// arrive while the webhook was answering. Started by the webhook, and every minute from
// netlify/functions/bot-jobs-runner.mts. Auth: x-cron-secret header.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (!requireCron(req, res)) return
  try {
    return res.status(200).json(await runFileJobs(22_000))
  } catch (e) {
    if (isMissingDbObject(e as { code?: string })) return res.status(200).json({ jobs: 0 })
    console.error('[channels] file jobs failed:', (e as Error)?.message)
    return res.status(500).json({ error: 'Cron failed' })
  }
}
