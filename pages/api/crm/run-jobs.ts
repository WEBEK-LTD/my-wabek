import type { NextApiRequest, NextApiResponse } from 'next'
import { requireCron } from '@/lib/security'
import { runCodJobs } from '@/lib/crm-qw/cod'
import { runReceiptJobs } from '@/lib/crm-qw/receipts'
import { watched } from '@/lib/job-watch'

// Scheduled CRM work (netlify/functions/crm-quickwins-runner.mts, every 5 minutes):
// COD reminders, no-answer timeouts, store sync retries, payment receipt reading.
// Auth: `x-cron-secret` header only.
export const config = { maxDuration: 26 }

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST' && req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  if (!requireCron(req, res)) return
  const [cod, receipts] = await watched('crm-jobs', () => Promise.all([
    runCodJobs(20000).catch(e => ({ error: (e as Error)?.message })),
    runReceiptJobs().catch(e => ({ error: (e as Error)?.message })),
  ]), r => !r.some(x => x && 'error' in x))
  return res.status(200).json({ cod, receipts })
}
