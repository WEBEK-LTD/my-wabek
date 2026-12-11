// CRM insights runner — called every 5 minutes by
// netlify/functions/insights-runner.mts (x-cron-secret):
//   1. product photos waiting to be read (lib/insights/photo.ts)
//   2. branch tagging of new contacts / orders by WhatsApp number (lib/crm-branches)
//   3. nightly recomputation of churn / RFM / CLV / forecast for accounts
//      that use insights (lib/insights/compute.ts), within the time budget.
import type { NextApiRequest, NextApiResponse } from 'next'
import { requireCron } from '@/lib/security'
import { processPhotoQueue } from '@/lib/insights/photo'
import { runScheduledInsights } from '@/lib/insights/compute'
import { runBranchAutotag } from '@/lib/crm-branches/server'

export const config = { maxDuration: 26 }

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (!requireCron(req, res)) return
  const started = Date.now()
  let photos: unknown, insights: unknown
  try { photos = await processPhotoQueue(started + 12_000) } catch (e) {
    console.error('[cron:insights] photos failed:', e)
    photos = { error: e instanceof Error ? e.message : String(e) }
  }
  let branches: unknown
  try { branches = await runBranchAutotag(started + 15_000) } catch (e) {
    console.error('[cron:insights] branch autotag failed:', e)
    branches = { error: e instanceof Error ? e.message : String(e) }
  }
  try { insights = await runScheduledInsights(started + 22_000) } catch (e) {
    console.error('[cron:insights] insights failed:', e)
    insights = { error: e instanceof Error ? e.message : String(e) }
  }
  return res.status(200).json({ ok: true, photos, branches, insights })
}
