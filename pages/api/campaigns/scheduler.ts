import { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireCron, getCronSecret } from '@/lib/security'
import { retryWebhookDeliveries } from '@/lib/outgoing-webhooks'
import { runnerLeaseExpired } from '@/lib/campaign-throughput'

// Called every minute by netlify/functions/campaign-runner.mts:
//   POST /api/campaigns/scheduler   header: x-cron-secret: <CRON_SECRET>
//
// Each due campaign is kicked off by calling POST /api/campaigns/:id
// {action:'start'} with the same cron header. Those calls are fired
// concurrently and we only wait a short time for each: the target function
// keeps running its batch after we stop waiting, and anything left over is
// picked up on the next tick (the campaign stays 'scheduled' until [id].ts
// marks it running), so the scheduler itself never hits the function timeout.
//
// Watchdog: a 'running' campaign is resumed when its sender is gone — the
// lease (meta.lock_until) ran out because a batch was handed over or the
// invocation was killed at the function limit, or (rows without a lease)
// there was no progress for 2 minutes. [id].ts claims it again atomically,
// so a campaign is never sent by two invocations at once.

const KICK_TIMEOUT_MS = 2500
const MAX_PER_TICK = 25

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (!requireCron(req, res)) return

  const db = supabaseAdmin()
  const now = new Date().toISOString()

  // Retry failed outgoing webhook deliveries (bounded, ~5s max) — runs on the
  // same every-minute tick so no extra scheduled function is needed.
  const webhookRetry = retryWebhookDeliveries(25).catch((e) => {
    console.error('[scheduler] webhook retry failed:', (e as Error)?.message)
    return { retried: 0, delivered: 0 }
  })

  const { data: due, error } = await db
    .from('campaigns')
    .select('id')
    .eq('status', 'scheduled')
    .lte('scheduled_at', now)
    .order('scheduled_at', { ascending: true })
    .limit(MAX_PER_TICK)

  if (error) {
    console.error('[scheduler] query failed:', error.message)
    await webhookRetry
    return res.status(500).json({ error: 'Query failed' })
  }

  // Running campaigns whose sender finished its batch or died.
  const { data: running, error: runErr } = await db
    .from('campaigns')
    .select('id, meta, started_at, updated_at')
    .eq('status', 'running')
    .order('updated_at', { ascending: true })
    .limit(MAX_PER_TICK * 2)
  if (runErr) console.error('[scheduler] running query failed:', runErr.message)
  const stale = (running || []).filter(c => runnerLeaseExpired(c as { meta?: Record<string, any> | null; started_at?: string | null; updated_at?: string | null }))
  if (stale.length) console.log(`[scheduler] resuming ${stale.length} running campaign(s) without an active sender`)

  const seen = new Set<string>()
  const campaigns = [...stale, ...(due || [])].filter(c => (seen.has(c.id) ? false : (seen.add(c.id), true))).slice(0, MAX_PER_TICK)
  if (!campaigns.length) {
    return res.status(200).json({ message: 'No campaigns due', processed: 0, webhooks: await webhookRetry })
  }

  const appUrl = process.env.NEXT_PUBLIC_APP_URL || process.env.URL || 'https://waabek.com'
  const cronSecret = getCronSecret() as string // requireCron guarantees it is set (CRON_SECRET or derived)

  const outcomes = await Promise.all(campaigns.map(async (campaign) => {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), KICK_TIMEOUT_MS)
    try {
      const r = await fetch(`${appUrl}/api/campaigns/${encodeURIComponent(campaign.id)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-cron-secret': cronSecret },
        body: JSON.stringify({ action: 'start' }),
        signal: ctrl.signal,
      })
      return r.ok ? 'started' : 'failed'
    } catch (e) {
      // Abort after the short wait is expected: the batch continues server-side.
      if ((e as Error)?.name === 'AbortError') return 'started'
      console.error(`[scheduler] start failed for campaign ${campaign.id}:`, (e as Error)?.message)
      return 'failed'
    } finally {
      clearTimeout(timer)
    }
  }))

  const started = outcomes.filter(o => o === 'started').length
  const failed = outcomes.length - started
  return res.status(200).json({ message: `Processed ${outcomes.length} campaigns`, processed: outcomes.length, started, failed, webhooks: await webhookRetry })
}
