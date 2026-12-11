import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireCron } from '@/lib/security'
import { runVoiceVideoJobs } from '@/lib/voice-video/cron'

// POST /api/voice-video/cron — every minute from netlify/functions/voice-video-runner.mts.
// Auth: x-cron-secret header.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (!requireCron(req, res)) return
  return res.status(200).json(await runVoiceVideoJobs(supabaseAdmin()))
}
