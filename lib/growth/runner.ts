// Growth background jobs, run every 5 minutes by netlify/functions/growth-runner.mts
// through POST /api/growth/run-jobs (cron secret):
//   - abandoned-cart reminders that are due
//   - review requests whose send time has come
//   - automatic campaigns that are due (each batch is sent by a request of its own)
import { supabaseAdmin } from '@/lib/supabase'
import { processDueCarts } from './carts'
import { sendReviewRequest } from './reviews'
import { runDueAutoCampaigns } from './auto-campaigns'
import { loadSettings, type GrowthSettings } from './settings'
import { hasGrowthFeature } from './plan'
import { takeTurns } from '@/lib/take-turns'

async function sendDueReviews(limit = 60, budgetMs = 14_000): Promise<{ sent: number; failed: number }> {
  const db = supabaseAdmin()
  const until = Date.now() + budgetMs
  const { data } = await db.from('review_requests').select('id, user_id, token, phone, name, contact_id, language, trigger, sent_at')
    .eq('status', 'scheduled').lte('send_at', new Date().toISOString()).order('send_at').limit(1000)
  const cache = new Map<string, GrowthSettings | null>()
  let sent = 0, failed = 0
  for (const row of takeTurns(data || [], r => r.user_id)) {
    if (sent + failed >= limit || Date.now() > until) break
    let settings = cache.get(row.user_id)
    if (settings === undefined) {
      settings = (await hasGrowthFeature(row.user_id, 'allow_review_requests')) ? await loadSettings(row.user_id).catch(() => null) : null
      cache.set(row.user_id, settings)
    }
    // Asked for by hand: also while the automatic requests are off.
    if (!settings || (!settings.reviews.enabled && row.trigger !== 'manual') || !settings.reviews.google_review_url) {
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
  // First: this only starts them, and the other two can take up the whole time.
  await step('auto_campaigns', () => runDueAutoCampaigns(now))
  await step('carts', () => processDueCarts())
  await step('reviews', () => sendDueReviews())
  return results
}
