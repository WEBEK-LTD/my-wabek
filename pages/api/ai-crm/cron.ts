import type { NextApiRequest, NextApiResponse } from 'next'
import { requireCron } from '@/lib/security'
import { runAiJobs } from '@/lib/ai-crm/jobs'

export const config = { maxDuration: 26 }

// POST /api/ai-crm/cron — every minute from netlify/functions/ai-crm-runner.mts.
// Transcriptions, conversation analyses, automatic summaries, reply scoring.
// Auth: x-cron-secret header.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (!requireCron(req, res)) return
  const out = await runAiJobs({ budgetMs: 18_000 })
  return res.status(200).json(out)
}
