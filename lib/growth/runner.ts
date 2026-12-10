// Growth background jobs, run every 5 minutes by netlify/functions/growth-runner.mts
// through POST /api/growth/run-jobs (cron secret):
//   - abandoned-cart reminders that are due
//   - review requests whose send time has come
//   - automatic campaigns (each once a day at its hour, in the account's time zone)
import { supabaseAdmin } from '@/lib/supabase'
import { processDueCarts } from './carts'
import { sendReviewRequest } from './reviews'
import { runDueAutoCampaigns } from './auto-campaigns'
import { loadSettings, type GrowthSettings } from './settings'
import { hasGrowthFeature } from './plan'

async function sendDueReviews(limit = 50): Promise<{ sent: number; failed: number }> {
  const db = supabaseAdmin()
  const { data } = await db.from('review_requests').select('id, user_id, token, phone, name, contact_id, language')
    .eq('status', 'scheduled').lte('send_at', new Date().toISOString()).order('send_at').limit(limit)
  const cache = new Map<string, GrowthSettings | null>()
  let sent = 0, failed = 0
  for (const row of data || []) {
    let settings = cache.get(row.user_id)
    if (settings === undefined) {
      settings = (await hasGrowthFeature(row.user_id, 'allow_review_requests')) ? await loadSettings(row.user_id).catch(() => null) : null
      cache.set(row.user_id, settings)
    }
    if (!settings || !settings.reviews.enabled || !settings.reviews.google_review_url) {
      await db.from('review_requests').update({ status: 'skipped', error: 'disabled' }).eq('id', row.id).eq('status', 'scheduled')
      continue
    }
    const r = await sendReviewRequest(row, settings)
    if (r.ok) sent++; else failed++
  }
  return { sent, failed }
}

export async function runGrowthJobs(now = new Date()) {
  const results: Record<string, unknown> = {}
  const step = async (name: string, fn: () => Promise<unknown>) => {
    try { results[name] = await fn() } catch (e) { results[name] = { error: (e as Error)?.message || 'failed' }; console.error(`[growth/runner] ${name}:`, (e as Error)?.message) }
  }
  await step('carts', () => processDueCarts())
  await step('reviews', () => sendDueReviews())
  // Campaigns: once per run is enough at minute granularity; they self-limit to once a day.
  if (now.getUTCMinutes() < 10) await step('auto_campaigns', () => runDueAutoCampaigns(now))
  return results
}
