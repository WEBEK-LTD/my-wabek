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
 * Delays up to this long run inline (a short "typing" pause) as long as the
 * request's time budget allows; anything longer is scheduled.
 */
export const BOT_INLINE_DELAY_MS = 3000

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
