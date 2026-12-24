// Campaign batching: time budget per serverless invocation and the duration
// estimate shown in the campaign builder. No server-only imports — used by
// pages/api/campaigns/[id].ts and by components/campaigns/CampaignWizard.tsx,
// so the estimate always follows the real batching.
//
// One invocation sends for at most BATCH_BUDGET_MS (the function is killed
// at ~26 s), then hands over to the next one:
//   - delay ≤ CHAIN_MAX_WAIT_MS: the invocation starts the next batch itself
//     right away (the next one waits out the rest of the delay first);
//   - longer delays (or when chaining is off): the every-minute scheduler
//     picks the campaign up once the delay has passed.

/** Send work per invocation (from the start of the request). */
export const BATCH_BUDGET_MS = 20_000
/** Time kept free for one more send + its DB writes before the deadline. */
export const SEND_RESERVE_MS = 3_000
/** The same for a file sent from a QR number: the WhatsApp Web server downloads and uploads it before it answers. */
export const MEDIA_SEND_RESERVE_MS = 12_000
/** The function is killed at about this time (maxDuration of the campaign route). */
export const FUNCTION_LIMIT_MS = 26_000
/** Kept free after a send to record its result before the function is killed. */
export const RECORD_RESERVE_MS = 3_000
/** Lease on a campaign row while an invocation sends: longer than the function limit, so a killed invocation's lease always runs out. */
export const LEASE_MS = 35_000
/** A batch hands over to a chained invocation only if the remaining delay is at most this. */
export const CHAIN_MAX_WAIT_MS = 14_000
/** Typical time for one send incl. DB writes (estimate only). */
export const AVG_SEND_MS = 900
/** The same for a file sent from a QR number. */
export const AVG_MEDIA_SEND_MS = 3_000
/** Hand-over overhead between two chained invocations (estimate only). */
export const CHAIN_OVERHEAD_MS = 2_500
/** Scheduler tick (netlify/functions/campaign-runner.mts runs every minute). */
export const SCHEDULER_TICK_MS = 60_000
/** Sleep in slices of at most this, re-checking pause / cancel in between. */
export const SLEEP_SLICE_MS = 4_000

/**
 * Before sleeping `delayMs` after a send at `elapsedMs` into the invocation:
 * sleep only if the sleep AND the next send still fit in the budget;
 * otherwise end the batch and let the next invocation wait out the delay.
 */
export function planSleep(elapsedMs: number, delayMs: number, budgetMs = BATCH_BUDGET_MS, reserveMs = SEND_RESERVE_MS): { sleepMs: number; endBatch: boolean } {
  const room = budgetMs - reserveMs - Math.max(0, elapsedMs)
  const d = Math.max(0, delayMs)
  if (d <= room) return { sleepMs: d, endBatch: false }
  return { sleepMs: 0, endBatch: true }
}

/** Whether there is still time for one more send at `elapsedMs`. */
export function canSendMore(elapsedMs: number, budgetMs = BATCH_BUDGET_MS, reserveMs = SEND_RESERVE_MS): boolean {
  return Math.max(0, elapsedMs) <= budgetMs - reserveMs
}

/** Contacts one invocation gets through with `delayMs` between sends (≥ 1). */
export function contactsPerBatch(delayMs: number, sendMs = AVG_SEND_MS, reserveMs = SEND_RESERVE_MS): number {
  let t = 0
  let n = 0
  for (;;) {
    if (!canSendMore(t, BATCH_BUDGET_MS, reserveMs)) break
    t += sendMs
    n++
    const p = planSleep(t, delayMs, BATCH_BUDGET_MS, reserveMs)
    if (p.endBatch) break
    t += p.sleepMs
    if (n > 10_000) break
  }
  return Math.max(1, n)
}

/** Time between the start of two consecutive batches. */
export function batchCycleMs(delayMs: number, chaining = true, sendMs = AVG_SEND_MS, reserveMs = SEND_RESERVE_MS): number {
  const k = contactsPerBatch(delayMs, sendMs, reserveMs)
  const busy = k * sendMs + (k - 1) * Math.max(0, delayMs)
  if (chaining && delayMs <= CHAIN_MAX_WAIT_MS) return busy + delayMs + CHAIN_OVERHEAD_MS
  // Next pickup: the first scheduler tick after the delay has passed (on average half a tick later).
  return busy + delayMs + SCHEDULER_TICK_MS / 2
}

/** Estimated total sending time for `recipients` with `delaySeconds` between messages (`media`: a file from a QR number). */
export function estimateCampaignDurationMs(recipients: number, delaySeconds: number, chaining = true, media = false): number {
  const n = Math.max(0, Math.floor(recipients || 0))
  if (!n) return 0
  const delayMs = Math.max(0, delaySeconds || 0) * 1000
  const [sendMs, reserveMs] = media ? [AVG_MEDIA_SEND_MS, MEDIA_SEND_RESERVE_MS] : [AVG_SEND_MS, SEND_RESERVE_MS]
  const k = contactsPerBatch(delayMs, sendMs, reserveMs)
  const batches = Math.ceil(n / k)
  const lastBatch = n - (batches - 1) * k
  return (batches - 1) * batchCycleMs(delayMs, chaining, sendMs, reserveMs) + lastBatch * sendMs + (lastBatch - 1) * delayMs
}

/** A running campaign without a lease (rows from before the lease existed) counts as dead after this long without progress. */
export const STALE_RUNNING_MS = 2 * 60 * 1000

/**
 * Whether a 'running' campaign's sender is gone: its lease (meta.lock_until)
 * has run out — a batch was handed over, or the invocation was killed — or,
 * for rows without a lease, there was no progress for STALE_RUNNING_MS.
 */
export function runnerLeaseExpired(
  c: { meta?: Record<string, any> | null; started_at?: string | null; updated_at?: string | null },
  now = Date.now(),
): boolean {
  const meta = c.meta || {}
  if (meta.lock_until) return Date.parse(meta.lock_until) <= now
  const last = Date.parse(meta.last_progress_at || c.started_at || c.updated_at || '') || 0
  return now - last >= STALE_RUNNING_MS
}

/** Number statuses that can send (older rows use other words for 'connected'). */
export const isConnectedStatus = (status: unknown): boolean => ['connected', 'active', 'open', 'ready'].includes(String(status || ''))

/** A due or running campaign waits this long for its number to come back; then it is paused and the owner is told. */
export const NUMBER_DOWN_GRACE_MS = 30 * 60_000
/** A campaign held up longer than this is never sent without asking the owner: its offer may be over. */
export const LATE_START_MS = 2 * 60 * 60_000

/** Why the system paused a campaign (meta.paused_reason). */
export type HoldReason = 'instance_disconnected' | 'sender_refused' | 'late_start' | 'error' | 'audience_required' | 'open_placeholders'

export type SchedulerVerdict = { action: 'start' | 'wait' } | { action: 'hold'; reason: HoldReason }

/**
 * What the scheduler does with a due 'scheduled' campaign, or with a 'running'
 * one whose sender is gone. In meta:
 *  - down_since: since when its number cannot send. Set by the scheduler while
 *    the number is not connected, and by the sender (with down_reason) when a
 *    send was refused because of the number or a batch broke off. The next
 *    message clears it.
 *  - start_now: the owner pressed Start and it waits for its turn. That is not
 *    late, and neither is a started campaign waiting for its send rules.
 */
export function schedulerVerdict(
  c: { status: string; scheduled_at?: string | null; started_at?: string | null; updated_at?: string | null; meta?: Record<string, any> | null },
  connected: boolean,
  now = Date.now(),
): SchedulerVerdict {
  const meta = c.meta || {}
  const running = c.status === 'running'
  const downTooLong = !!meta.down_since && now - Date.parse(meta.down_since) >= NUMBER_DOWN_GRACE_MS
  if (!connected) return downTooLong ? { action: 'hold', reason: 'instance_disconnected' } : { action: 'wait' }
  if (running && downTooLong && meta.down_reason) return { action: 'hold', reason: downHoldReason(meta.down_reason) }
  if (running || (!c.started_at && !meta.start_now)) {
    const since = Date.parse((running ? meta.last_progress_at || c.updated_at : c.scheduled_at) || '')
    if (now - since > LATE_START_MS) return { action: 'hold', reason: 'late_start' }
  }
  return { action: 'start' }
}

/** meta.down_reason ('error' or a failure reason of the message logs) → why the campaign is paused. */
function downHoldReason(reason: unknown): HoldReason {
  if (reason === 'error') return 'error'
  return ['disconnected', 'wa_web_unreachable', 'token_expired'].includes(String(reason)) ? 'instance_disconnected' : 'sender_refused'
}
