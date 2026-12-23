import type { NextApiRequest, NextApiResponse } from 'next'
import { requireCron } from '@/lib/security'
import { runDueJobs } from '@/lib/automation-hooks/sheets'

export const config = { maxDuration: 26 }

// POST /api/zapier/sheets/run — cron only (x-cron-secret), every ten minutes from
// netlify/functions/sheets-sync-runner.mts: runs the due Google Sheets syncs.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (!requireCron(req, res)) return
  return res.status(200).json({ ok: true, ...(await runDueJobs()) })
}
