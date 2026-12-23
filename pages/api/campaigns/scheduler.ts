import { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireCron, getCronSecret } from '@/lib/security'
import { retryWebhookDeliveries } from '@/lib/outgoing-webhooks'
import { isConnectedStatus, runnerLeaseExpired, schedulerVerdict } from '@/lib/campaign-throughput'
import { holdCampaign, updateCampaignIfUnchanged, type HeldCampaign } from '@/lib/campaign-hold'
import { selectAll } from '@/lib/reports/server'

// Called every minute by netlify/functions/campaign-runner.mts:
//   POST /api/campaigns/scheduler   header: x-cron-secret: <CRON_SECRET>
//
// Looks at every due campaign, longest waiting first, and at every 'running'
// one whose sender is gone: its lease (meta.lock_until) ran out because a
// batch was handed over or the invocation was killed at the function limit,
// or (rows without a lease) there was no progress for 2 minutes.
// schedulerVerdict() (lib/campaign-throughput.ts) decides for each one:
//   start: kicked off by calling POST /api/campaigns/:id {action:'start'} with
//          the same cron header. We only wait a short time for each: the target
//          function keeps running its batch after that. It claims the campaign
//          atomically, so it is never sent by two invocations at once;
//   wait:  its number is not connected (meta.down_since is noted);
//   hold:  waited too long: paused, and the owner is told (lib/campaign-hold.ts).
// Only the first campaign of a number is kicked, and one that cannot start
// never keeps the others waiting. What does not fit in this tick is next.
export const config = { maxDuration: 26 }

const KICK_TIMEOUT_MS = 2500
const AT_ONCE = 25
/** No new work after this long into a tick. */
const TICK_BUDGET_MS = 15_000
const COLUMNS = 'id, user_id, name, instance_id, status, scheduled_at, started_at, updated_at, meta'
type Candidate = HeldCampaign & { instance_id: string | null; started_at: string | null; updated_at: string | null }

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

  let due: Candidate[], running: Candidate[]
  const connected = new Set<string>()
  try {
    due = await selectAll<Candidate>(db.from('campaigns').select(COLUMNS).eq('status', 'scheduled').lte('scheduled_at', now)
      .order('scheduled_at', { ascending: true }).order('id', { ascending: true }))
    running = await selectAll<Candidate>(db.from('campaigns').select(COLUMNS).eq('status', 'running')
      .order('updated_at', { ascending: true }).order('id', { ascending: true }))
    const numbers = Array.from(new Set([...due, ...running].map(c => c.instance_id).filter(Boolean))) as string[]
    for (let i = 0; i < numbers.length; i += 200) {
      const { data, error } = await db.from('whatsapp_instances').select('id, status').in('id', numbers.slice(i, i + 200))
      if (error) throw error
      for (const n of data || []) if (isConnectedStatus(n.status)) connected.add(n.id)
    }
  } catch (e) {
    console.error('[scheduler] query failed:', (e as Error)?.message)
    await webhookRetry
    return res.status(500).json({ error: 'Query failed' })
  }

  const waitingSince = (c: Candidate) => Date.parse((c.status === 'running' ? c.updated_at : c.scheduled_at) || '') || 0
  const campaigns = [...running.filter(c => runnerLeaseExpired(c)), ...due].sort((a, b) => waitingSince(a) - waitingSince(b))
  if (!campaigns.length) {
    return res.status(200).json({ message: 'No campaigns due', processed: 0, webhooks: await webhookRetry })
  }

  const appUrl = process.env.NEXT_PUBLIC_APP_URL || process.env.URL || 'https://waabek.com'
  const cronSecret = getCronSecret() as string // requireCron guarantees it is set (CRON_SECRET or derived)

  const kick = async (id: string): Promise<'started' | 'failed'> => {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), KICK_TIMEOUT_MS)
    try {
      const r = await fetch(`${appUrl}/api/campaigns/${encodeURIComponent(id)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-cron-secret': cronSecret },
        body: JSON.stringify({ action: 'start' }),
        signal: ctrl.signal,
      })
      return r.ok ? 'started' : 'failed'
    } catch (e) {
      // Abort after the short wait is expected: the batch continues server-side.
      if ((e as Error)?.name === 'AbortError') return 'started'
      throw e
    } finally {
      clearTimeout(timer)
    }
  }

  // Numbers with a campaign that is being sent, or that one was kicked for in this tick.
  const busy = new Set(running.map(c => c.instance_id))
  const handle = async (c: Candidate): Promise<'started' | 'failed' | 'waiting' | 'paused'> => {
    const meta = c.meta || {}
    const verdict = schedulerVerdict(c, !!c.instance_id && connected.has(c.instance_id))
    if (verdict.action === 'hold') return (await holdCampaign(db, c, verdict.reason)) ? 'paused' : 'waiting'
    if (verdict.action === 'wait') {
      if (!meta.down_since) await updateCampaignIfUnchanged(db, c, {}, { down_since: new Date().toISOString() })
      return 'waiting'
    }
    const queued = c.status === 'scheduled' && busy.has(c.instance_id)
    busy.add(c.instance_id)
    // The number is connected again, or it is busy with another campaign (shown on the campaign's page).
    const note = { ...(meta.down_since && !meta.down_reason ? { down_since: null } : {}), ...(queued && !meta.queued_reason ? { queued_reason: 'instance_busy' } : {}) }
    if (Object.keys(note).length) await updateCampaignIfUnchanged(db, c, {}, note)
    return queued ? 'waiting' : kick(c.id)
  }

  const deadline = Date.now() + TICK_BUDGET_MS
  const outcomes: string[] = []
  for (let i = 0; i < campaigns.length && Date.now() < deadline; i += AT_ONCE) {
    outcomes.push(...await Promise.all(campaigns.slice(i, i + AT_ONCE).map(c => handle(c).catch(e => {
      console.error(`[scheduler] campaign ${c.id} failed:`, (e as Error)?.message)
      return 'failed'
    }))))
  }

  const count = (o: string) => outcomes.filter(x => x === o).length
  return res.status(200).json({
    message: `Processed ${outcomes.length} campaigns`, processed: outcomes.length, started: count('started'), failed: count('failed'),
    waiting: count('waiting'), paused: count('paused'), webhooks: await webhookRetry,
  })
}
