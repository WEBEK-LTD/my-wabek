// Scheduled bot steps (migration 042 `bot_scheduled_jobs`). Server-side only.
//
// The inbound webhooks answer within a few seconds (Meta retries otherwise)
// and a serverless function is frozen once it has answered, so anything a bot
// has to do LATER — the steps after an automation / chatbot "delay" node, or
// an AI reply that did not fit in the webhook's time budget — is stored here
// and run by the every-minute cron (netlify/functions/bot-jobs-runner.mts →
// POST /api/automation/run-jobs → lib/bot-jobs-runner.ts).
//
// This module only enqueues (no engine imports, so the engines can use it).
import { v4 as uuidv4 } from 'uuid'
import { supabaseAdmin } from './supabase'
import { isMissingDbObject, warnMissingOnce } from './db-compat'

export type BotJobKind = 'automation_resume' | 'chatbot_resume' | 'ai_reply'

/** Longest delay a "delay" node may ask for (matches the flow editors). */
export const BOT_MAX_DELAY_SECONDS = 60
/**
 * How much delay one run waits out itself, as far as the request's time
 * budget (`deadline`) allows: a job comes back about on time, waiting is
 * exact. Longer delays are scheduled.
 */
export const inlineDelayMs = (deadline?: number): number => (deadline ? 10_000 : 3000)

/** The runner is started for a job that is due this soon; later ones are left to the every-minute cron. */
const KICK_WITHIN_MS = 20_000
/** Starts per account and minute. Whatever comes on top is picked up by the runs under way. */
const KICKS_PER_MINUTE = 10

/** Starts the runner now (it waits for jobs that are due shortly). Best effort: the cron is behind it. */
async function kickRunner(userId: string): Promise<void> {
  if (!process.env.NEXT_PUBLIC_APP_URL && !process.env.URL) return
  try {
    const [{ hitRateLimit }, { kickCronRoute }] = await Promise.all([import('./middleware'), import('./cron-kick')])
    if (await hitRateLimit(`bot-jobs-kick:${userId}`, KICKS_PER_MINUTE, 60)) await kickCronRoute('/api/automation/run-jobs', {}, 800)
  } catch (e) { console.error('[bot-jobs] runner not started:', (e as Error)?.message) }
}

/** One more run of an automation flow or chatbot, one more answer to a WhatsApp Flow (migration 552). Never throws. */
export async function countBotRun(kind: 'automation' | 'chatbot' | 'wa_flow', id: string): Promise<void> {
  const { error } = await supabaseAdmin().rpc('bot_count_run', { p_kind: kind, p_id: id })
  if (error) console.error('[bot-jobs] run not counted:', error.message)
}

let _tableMissing = false

/** Whether jobs can be scheduled (false until migration 042 is applied). */
export function botJobsAvailable(): boolean {
  return !_tableMissing
}

export async function enqueueBotJob(job: {
  userId: string
  instanceId: string | null
  kind: BotJobKind
  payload: Record<string, unknown>
  runAt: Date
}): Promise<string | null> {
  if (_tableMissing) return null
  const id = uuidv4()
  try {
    const { error } = await supabaseAdmin().from('bot_scheduled_jobs').insert({
      id,
      user_id: job.userId,
      instance_id: job.instanceId,
      kind: job.kind,
      payload: job.payload,
      run_at: job.runAt.toISOString(),
      status: 'pending',
    })
    if (error) {
      if (isMissingDbObject(error)) {
        _tableMissing = true
        warnMissingOnce('bot_scheduled_jobs (delayed bot steps run inline, capped)', error)
      } else {
        console.error('[bot-jobs] enqueue failed:', error.message)
      }
      return null
    }
    if (job.runAt.getTime() - Date.now() <= KICK_WITHIN_MS) await kickRunner(job.userId)
    return id
  } catch (e) {
    console.error('[bot-jobs] enqueue failed:', (e as Error)?.message)
    return null
  }
}

/** Clamp a node's "seconds" value to 0..BOT_MAX_DELAY_SECONDS (ms). */
export function delayNodeMs(raw: unknown, fallbackSeconds = 1): number {
  const n = Math.floor(Number(raw))
  const secs = Number.isFinite(n) && n > 0 ? n : fallbackSeconds
  return Math.min(Math.max(secs, 0), BOT_MAX_DELAY_SECONDS) * 1000
}
