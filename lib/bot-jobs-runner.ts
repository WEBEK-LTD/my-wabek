// Runs due bot_scheduled_jobs (see lib/bot-jobs.ts). Called every minute by
// POST /api/automation/run-jobs (netlify/functions/bot-jobs-runner.mts).
// Server-side only.
import { supabaseAdmin } from './supabase'
import { isMissingDbObject, warnMissingOnce } from './db-compat'
import { isAccountSuspended } from './account-state'
import { createPlanCheck } from './bot-guard'
import { resumeAutomationFlow } from './automation-engine'
import { resumeChatbotSession } from './chatbot-engine'
import { processAIReply } from './ai-engine'
import { withTimeout } from './raw-body'

const MAX_ATTEMPTS = 3
/** A job still 'running' this long after it was claimed is considered dead (function killed mid-run). */
const LOCK_MS = 2 * 60 * 1000
/** Jobs older than this are dropped instead of sent (a reply hours late is worse than none). */
const MAX_LATENESS_MS = 30 * 60 * 1000

interface JobRow {
  id: string
  user_id: string
  instance_id: string | null
  kind: string
  payload: Record<string, unknown> | null
  run_at: string
  attempts: number | null
}

async function runJob(job: JobRow, deadline: number): Promise<string> {
  const payload = (job.payload && typeof job.payload === 'object' ? job.payload : {}) as Record<string, unknown>
  const planCheck = createPlanCheck()
  if (Date.now() - Date.parse(job.run_at) > MAX_LATENESS_MS) return 'skipped:too_late'
  if (await isAccountSuspended(job.user_id)) return 'skipped:account_suspended'

  if (job.kind === 'automation_resume') {
    if (!job.instance_id) return 'skipped:no_instance'
    const r = await resumeAutomationFlow({ userId: job.user_id, instanceId: job.instance_id, payload, planCheck, deadline })
    return r.skipped ? `skipped:${r.skipped}` : r.sent ? 'sent' : 'done'
  }
  if (job.kind === 'chatbot_resume') {
    const r = await resumeChatbotSession({ userId: job.user_id, instanceId: job.instance_id, payload, planCheck, deadline })
    return r.skipped ? `skipped:${r.skipped}` : r.sent ? 'sent' : 'done'
  }
  if (job.kind === 'ai_reply' && typeof payload.channel_conversation_id === 'string') {
    // AI reply on an Instagram / Messenger / Telegram / SMS / email conversation (lib/channels/bots.ts).
    const { channelBotTarget } = await import('./channels/bots')
    const { channelInstance } = await import('./channels/bot-target')
    const { loadInstanceAISettings } = await import('./ai-engine')
    const target = await channelBotTarget(job.user_id, payload.channel_conversation_id)
    if (!target?.configInstanceId) return 'skipped:channel_gone'
    const settings = await loadInstanceAISettings(job.user_id, target.configInstanceId)
    const mode = payload.agent_mode === 'only' || payload.agent_mode === 'skip' ? payload.agent_mode : 'default'
    const ok = await processAIReply({
      userId: job.user_id, instanceId: target.accountId, instance: channelInstance(job.user_id, target),
      from: String(payload.from || ''), message: String(payload.message || ''),
      contactId: (payload.contact_id as string | null) || null, contactName: (payload.contact_name as string | null) || undefined,
      planCheck, allowQueue: false, deadline, settings, agentMode: mode,
      repliedSinceSkip: typeof payload.queued_at === 'string' ? payload.queued_at : undefined,
    })
    return ok ? 'sent' : 'done'
  }
  if (job.kind === 'ai_reply') {
    if (!job.instance_id) return 'skipped:no_instance'
    const { data: instance } = await supabaseAdmin().from('whatsapp_instances').select('*')
      .eq('id', job.instance_id).eq('user_id', job.user_id).maybeSingle()
    if (!instance) return 'skipped:instance_gone'
    const ok = await processAIReply({
      userId: job.user_id, instanceId: job.instance_id, instance,
      from: String(payload.from || ''), message: String(payload.message || ''),
      contactId: (payload.contact_id as string | null) || null,
      contactName: (payload.contact_name as string | null) || undefined,
      planCheck, allowQueue: false, deadline,
      repliedSinceSkip: typeof payload.queued_at === 'string' ? payload.queued_at : undefined,
    })
    return ok ? 'sent' : 'done'
  }
  return 'skipped:unknown_kind'
}

/**
 * Claim and run due jobs. Each job is claimed with a conditional update
 * (status pending → running), so overlapping cron runs never run one twice.
 */
export async function processDueBotJobs(opts: { limit?: number; budgetMs?: number } = {}): Promise<{ due: number; ran: number; failed: number; skipped: number } | { missing: true }> {
  const db = supabaseAdmin()
  const limit = opts.limit ?? 25
  const startedAt = Date.now()
  const budgetMs = opts.budgetMs ?? 20_000
  const now = new Date()

  // A job whose runner died mid-run may already have sent its message:
  // mark it failed instead of running it again (no duplicate messages).
  await db.from('bot_scheduled_jobs')
    .update({ status: 'failed', last_error: 'Runner stopped while running the job', updated_at: now.toISOString() })
    .eq('status', 'running').lt('locked_until', now.toISOString())
    .then(() => {}, () => {})

  const { data: due, error } = await db.from('bot_scheduled_jobs')
    .select('id, user_id, instance_id, kind, payload, run_at, attempts')
    .eq('status', 'pending')
    .lte('run_at', new Date(Date.now() + 5000).toISOString())
    .order('run_at', { ascending: true })
    .limit(limit)
  if (error) {
    if (isMissingDbObject(error)) { warnMissingOnce('bot_scheduled_jobs', error); return { missing: true } }
    console.error('[bot-jobs] query failed:', error.message)
    return { due: 0, ran: 0, failed: 0, skipped: 0 }
  }
  if (!due?.length) return { due: 0, ran: 0, failed: 0, skipped: 0 }

  let ran = 0, failed = 0, skipped = 0
  await Promise.all((due as JobRow[]).map(async job => {
    const attempts = (job.attempts || 0) + 1
    const { data: claimed } = await db.from('bot_scheduled_jobs')
      .update({ status: 'running', attempts, locked_until: new Date(Date.now() + LOCK_MS).toISOString(), updated_at: new Date().toISOString() })
      .eq('id', job.id).eq('status', 'pending')
      .select('id')
    if (!claimed?.length) return // another run took it

    // Each job gets what is left of the runner's budget.
    const deadline = Math.max(startedAt + budgetMs, Date.now() + 3000)
    let outcome = 'done'
    let errorText: string | null = null
    try {
      const r = await withTimeout(runJob(job, deadline), Math.max(1000, deadline - Date.now() + 2000), 'timeout')
      outcome = r
      if (r === 'timeout') errorText = 'Timed out'
    } catch (e) {
      outcome = 'error'
      errorText = ((e as Error)?.message || 'Job failed').slice(0, 300)
    }

    if (outcome === 'error' || outcome === 'timeout') {
      failed++
      // A timed-out job may still be sending in the background: never retry
      // it (a duplicate message is worse than a missing one).
      await db.from('bot_scheduled_jobs').update({
        status: outcome === 'timeout' || attempts >= MAX_ATTEMPTS ? 'failed' : 'pending',
        last_error: errorText,
        run_at: new Date(Date.now() + 60_000).toISOString(),
        updated_at: new Date().toISOString(),
      }).eq('id', job.id)
      return
    }
    if (outcome.startsWith('skipped')) skipped++
    else ran++
    await db.from('bot_scheduled_jobs').update({
      status: 'done', last_error: outcome.startsWith('skipped') ? outcome : null, updated_at: new Date().toISOString(),
    }).eq('id', job.id)
  }))

  // Housekeeping: finished jobs are kept a week for debugging.
  if (Math.random() < 0.05) {
    await db.from('bot_scheduled_jobs').delete()
      .in('status', ['done', 'failed']).lt('updated_at', new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString())
      .then(() => {}, () => {})
  }

  return { due: due.length, ran, failed, skipped }
}
