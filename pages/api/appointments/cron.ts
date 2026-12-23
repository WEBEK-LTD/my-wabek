import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireCron } from '@/lib/security'
import { runSchedulingJobs } from '@/lib/appointments/cron'

export const config = { maxDuration: 26 }

// POST /api/appointments/cron — every minute from netlify/functions/appointments-runner.mts.
// Auth: x-cron-secret header.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (!requireCron(req, res)) return
  const out = await runSchedulingJobs(supabaseAdmin())
  return res.status(200).json(out)
}
