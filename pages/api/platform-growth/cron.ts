// POST /api/platform-growth/cron — hourly (netlify/functions/platform-growth-runner.mts).
// Auth: `x-cron-secret` header only.
//   1. trial jobs: day-10 / day-13 reminders, conversions, expiry → Free (lib/platform-growth/trial/server)
//   2. marketplace: expired one-time install tokens are cleared (lib/platform-growth/marketplace/server)
//   3. marketplace: installs whose app never fetched its key get a new offer
import type { NextApiRequest, NextApiResponse } from 'next'
import { requireCron } from '@/lib/security'
import { supabaseAdmin } from '@/lib/supabase'
import { runTrialJobs } from '@/lib/platform-growth/trial/server'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST' && req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  if (!requireCron(req, res)) return
  const db = supabaseAdmin()
  const out: Record<string, unknown> = {}
  try { out.trial = await runTrialJobs(db) } catch (e) { out.trial = { error: (e as Error)?.message || 'failed' } }
  try {
    const mp = await import('@/lib/platform-growth/marketplace/server') as { cleanupExpiredInstallTokens?: (db: ReturnType<typeof supabaseAdmin>) => Promise<unknown> }
    out.marketplace_tokens = mp.cleanupExpiredInstallTokens ? await mp.cleanupExpiredInstallTokens(db) : 'skipped'
  } catch (e) { out.marketplace_tokens = { error: (e as Error)?.message || 'failed' } }
  try {
    const { reconnectInstalls } = await import('@/lib/platform-growth/marketplace/server')
    out.marketplace_reconnect = await reconnectInstalls(db)
  } catch (e) { out.marketplace_reconnect = { error: (e as Error)?.message || 'failed' } }
  return res.status(200).json(out)
}
