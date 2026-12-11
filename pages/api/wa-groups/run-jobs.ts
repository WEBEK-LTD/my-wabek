import type { NextApiRequest, NextApiResponse } from 'next'
import { requireCron } from '@/lib/security'
import { runGroupSendJobs } from '@/lib/wa-groups/server'

// POST /api/wa-groups/run-jobs — cron only (x-cron-secret), every minute from
// netlify/functions/wa-groups-runner.mts: paced sends to WhatsApp groups.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (!requireCron(req, res)) return
  try {
    return res.status(200).json({ ok: true, ...(await runGroupSendJobs()) })
  } catch (e) {
    console.error('[wa-groups] runner failed:', (e as Error)?.message)
    return res.status(500).json({ ok: false })
  }
}
