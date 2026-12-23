// POST /api/commerce/cron — hourly commerce jobs (netlify/functions/commerce-runner.mts).
// Auth: `x-cron-secret` header only.
import type { NextApiRequest, NextApiResponse } from 'next'
import { requireCron } from '@/lib/security'
import { runCommerceCron } from '@/lib/commerce/cron'
import { isMissingDbObject } from '@/lib/db-compat'

export const config = { maxDuration: 26 }

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST' && req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  if (!requireCron(req, res)) return
  try {
    return res.status(200).json(await runCommerceCron())
  } catch (e) {
    if (isMissingDbObject(e)) return res.status(200).json({ skipped: 'migration 140 not applied' })
    console.error('[commerce cron] failed:', (e as Error)?.message)
    return res.status(500).json({ error: 'cron failed' })
  }
}
