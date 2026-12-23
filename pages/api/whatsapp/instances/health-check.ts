import { NextApiRequest, NextApiResponse } from 'next'
import { requireCron } from '@/lib/security'
import { checkCloudInstancesHealth } from '@/lib/instance-health'

export const config = { maxDuration: 26 }

// POST /api/whatsapp/instances/health-check — cron only (x-cron-secret), every
// 30 minutes from netlify/functions/bot-jobs-runner.mts. Marks Cloud API
// numbers that Meta does not let send any more as disconnected (+ notification)
// and records why customers' messages cannot arrive.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (!requireCron(req, res)) return
  try {
    const result = await checkCloudInstancesHealth(200)
    return res.status(200).json({ ok: true, ...result })
  } catch (e) {
    console.error('[instances/health-check] error:', (e as Error)?.message)
    return res.status(500).json({ ok: false, error: 'Health check failed' })
  }
}
