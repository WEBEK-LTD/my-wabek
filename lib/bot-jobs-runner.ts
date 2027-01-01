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
import { logSendFailure } from './message-logs/record'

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
      afterStaff: payload.after_staff === true,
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
      afterStaff: payload.after_staff === true,
    })
    return ok ? 'sent' : 'done'
  }
  return 'skipped:unknown_kind'
}

const LANES = 25
/** Less time than this is too little to begin a job. */
const MIN_JOB_MS = 3000

/** A step dropped for being late: the message logs show it with the flow it belongs to. */
async function logDropped(job: JobRow): Promise<void> {
  const payload = job.payload || {}
  const session = job.kind === 'chatbot_resume' && payload.session_id
    ? (await supabaseAdmin().from('chatbot_sessions').select('contact_phone').eq('id', String(payload.session_id)).maybeSingle()).data : null
  await logSendFailure({
    userId: job.user_id, source: job.kind === 'automation_resume' ? 'automation' : job.kind === 'chatbot_resume' ? 'chatbot' : 'ai_assistant',
    to: String(payload.from || session?.contact_phone || '') || null, instanceId: job.instance_id,
    errorCode: 'too_late', errorMessage: 'The step was more than 30 minutes late and was not sent',
    meta: payload.flow_id ? { flow_id: payload.flow_id } : null,
  })
}

type RunResult = { due: number; ran: number; failed: number; skipped: number }

/**
 * Claim and run the jobs that are due, and those that come due before the
 * time is up: accounts take turns (bot_jobs_due, migration 552), and nobody
 * waits for somebody else's slow job. Each job is claimed with a conditional
 * update (status pending → running), so overlapping runs never run one twice.
 */
export async function processDueBotJobs(opts: { budgetMs?: number } = {}): Promise<RunResult | { missing: true }> {
  const db = supabaseAdmin()
  const end = Date.now() + (opts.budgetMs ?? 20_000)
  const now = new Date().toISOString()
  const out: RunResult = { due: 0, ran: 0, failed: 0, skipped: 0 }

  // A job whose runner died mid-run may already have sent its message:
  // mark it failed instead of running it again (no duplicate messages).
  await db.from('bot_scheduled_jobs')
    .update({ status: 'failed', last_error: 'Runner stopped while running the job', updated_at: now })
    .eq('status', 'running').lt('locked_until', now)
    .then(() => {}, () => {})

  const runOne = async (job: JobRow) => {
    const attempts = (job.attempts || 0) + 1
    const { data: claimed } = await db.from('bot_scheduled_jobs')
      .update({ status: 'running', attempts, locked_until: new Date(Date.now() + LOCK_MS).toISOString(), updated_at: new Date().toISOString() })
      .eq('id', job.id).eq('status', 'pending')
      .select('id')
    if (!claimed?.length) return // another run took it
    out.due++

    // Each job gets what is left of the runner's budget.
    const deadline = Math.max(end, Date.now() + MIN_JOB_MS)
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
      out.failed++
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
    if (outcome.startsWith('skipped')) out.skipped++
    else out.ran++
    if (outcome === 'skipped:too_late') await logDropped(job)
    await db.from('bot_scheduled_jobs').update({
      status: 'done', last_error: outcome.startsWith('skipped') ? outcome : null, updated_at: new Date().toISOString(),
    }).eq('id', job.id)
  }

  const known = new Set<string>()
  const queue: JobRow[] = []
  let loadedAt = 0
  /** How many the last look brought that were not known: some, then there may be more. */
  let fresh = 0
  let loading: Promise<void> | null = null
  let failure: { message?: string } | null = null
  const load = () => (loading = loading || (async () => {
    const { data, error } = await db.rpc('bot_jobs_due', { p_until: new Date(end - MIN_JOB_MS).toISOString(), p_limit: 100 })
    if (error) failure = error
    const more = ((data || []) as JobRow[]).filter(j => !known.has(j.id))
    for (const j of more) { known.add(j.id); queue.push(j) }
    fresh = more.length
    loadedAt = Date.now()
    loading = null
  })())
  await load()
  const failed = failure as { message?: string } | null
  if (failed) {
    if (isMissingDbObject(failed)) { warnMissingOnce('bot_scheduled_jobs', failed); return { missing: true } }
    console.error('[bot-jobs] query failed:', failed.message)
    return out
  }

  await Promise.all(Array.from({ length: LANES }, async () => {
    while (Date.now() < end - MIN_JOB_MS) {
      const i = queue.findIndex(j => Date.parse(j.run_at) <= Date.now())
      if (i >= 0) { await runOne(queue.splice(i, 1)[0]); continue }
      // Nothing is due right now: look for new ones every second while something is still to come.
      if (Date.now() - loadedAt >= 1000 || (!queue.length && fresh)) { await load(); if (queue.some(j => Date.parse(j.run_at) <= Date.now())) continue }
      if (!queue.length) return
      const next = Math.min(...queue.map(j => Date.parse(j.run_at))) - Date.now()
      await new Promise(done => setTimeout(done, Math.min(Math.max(next, 20), 1000)))
    }
  }))

  // Housekeeping: finished jobs are kept a week for debugging.
  if (Math.random() < 0.05) {
    await db.from('bot_scheduled_jobs').delete()
      .in('status', ['done', 'failed']).lt('updated_at', new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString())
      .then(() => {}, () => {})
  }
  return out
}
