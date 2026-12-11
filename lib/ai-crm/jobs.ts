// CRM AI background work (ai_jobs, migration 220) — server only.
// Every minute (netlify/functions/ai-crm-runner.mts → POST /api/ai-crm/cron):
//   1. queue automatic summaries of conversations resolved recently (Pro+, opt-in)
//   2. queue reply scoring of recent human inbox replies (Business, opt-in, daily cap)
//   3. run due jobs within the time budget (claimed one by one: no double work)
//   4. clean old finished jobs
import { supabaseAdmin } from '@/lib/supabase'
import { isMissingDbObject } from '@/lib/db-compat'
import { accessFromPlan, featureOn, loadSettings, type DB } from './server'

export type JobKind = 'transcribe' | 'analyze' | 'summary' | 'score_reply' | 'tone_build'

/** Queue a job; with a dedupe key a pending job is reused (its run time moves: debounce). */
export async function enqueueJob(db: DB, p: { userId: string; kind: JobKind; dedupeKey?: string | null; payload?: Record<string, unknown>; runAt?: Date }): Promise<void> {
  const runAt = (p.runAt || new Date()).toISOString()
  const { error } = await db.from('ai_jobs').insert({ user_id: p.userId, kind: p.kind, dedupe_key: p.dedupeKey || null, payload: p.payload || {}, run_at: runAt })
  if (!error) return
  if ((error as { code?: string }).code === '23505' && p.dedupeKey) {
    await db.from('ai_jobs').update({ run_at: runAt, payload: p.payload || {}, updated_at: new Date().toISOString() })
      .eq('user_id', p.userId).eq('kind', p.kind).eq('dedupe_key', p.dedupeKey).eq('status', 'pending')
    return
  }
  if (!isMissingDbObject(error)) console.error('[ai-crm] enqueue failed:', error.message)
}

const MAX_ATTEMPTS = 3

interface JobRow { id: string; user_id: string; kind: JobKind; payload: Record<string, unknown>; attempts: number }

async function runJob(job: JobRow): Promise<'done' | 'skipped'> {
  const p = job.payload || {}
  switch (job.kind) {
    case 'transcribe': {
      const { transcribeMessage } = await import('./transcribe')
      const r = await transcribeMessage(job.user_id, String(p.message_id))
      if (r === 'failed') throw new Error('transcription_failed')
      return r === 'done' ? 'done' : 'skipped'
    }
    case 'analyze': {
      const { analyzeContact } = await import('./analysis')
      const r = await analyzeContact(job.user_id, String(p.contact_id))
      return r.skipped ? 'skipped' : 'done'
    }
    case 'summary': {
      const { summarizeContact } = await import('./summary')
      await summarizeContact({ ownerId: job.user_id, contactId: String(p.contact_id), instanceId: (p.instance_id as string) || null, trigger: 'auto', uiLang: (p.lang as string) || null })
      return 'done'
    }
    case 'score_reply': {
      const { scoreReply } = await import('./coaching')
      return (await scoreReply(job.user_id, String(p.message_id))) === 'done' ? 'done' : 'skipped'
    }
    case 'tone_build': {
      const { buildToneProfile } = await import('./tone')
      await buildToneProfile(job.user_id)
      return 'done'
    }
  }
}

export async function runAiJobs(opts: { budgetMs: number }): Promise<Record<string, unknown>> {
  const db = supabaseAdmin()
  const started = Date.now()
  const out: Record<string, unknown> = {}
  const step = async (name: string, fn: () => Promise<unknown>) => {
    try { out[name] = await fn() } catch (e) {
      if (isMissingDbObject(e)) { out[name] = 'not_migrated'; return }
      out[name] = { error: (e as Error)?.message }
      console.error(`[ai-crm cron] ${name}:`, (e as Error)?.message)
    }
  }

  await step('auto_summaries', () => queueAutoSummaries(db))
  await step('coaching', () => queueCoaching(db))

  await step('jobs', async () => {
    let done = 0, skipped = 0, failed = 0
    while (Date.now() - started < opts.budgetMs) {
      const { data, error } = await db.from('ai_jobs').select('id, user_id, kind, payload, attempts')
        .eq('status', 'pending').lte('run_at', new Date().toISOString()).order('run_at').limit(10)
      if (error) throw error
      if (!data?.length) break
      for (const j of data as JobRow[]) {
        if (Date.now() - started >= opts.budgetMs) break
        const { data: claimed } = await db.from('ai_jobs').update({ status: 'running', attempts: j.attempts + 1, updated_at: new Date().toISOString() })
          .eq('id', j.id).eq('status', 'pending').select('id')
        if (!claimed?.length) continue
        try {
          const r = await runJob(j)
          await db.from('ai_jobs').update({ status: r, last_error: null, updated_at: new Date().toISOString() }).eq('id', j.id)
          if (r === 'done') done++; else skipped++
        } catch (e) {
          const code = (e as { code?: string })?.code
          const final = j.attempts + 1 >= MAX_ATTEMPTS || ['quota_exceeded', 'feature_off', 'no_messages', 'not_enough_messages'].includes(String(code))
          await db.from('ai_jobs').update({
            status: final ? 'failed' : 'pending', last_error: String(code || (e as Error)?.message || 'error').slice(0, 300),
            run_at: new Date(Date.now() + 2 ** (j.attempts + 1) * 60_000).toISOString(), updated_at: new Date().toISOString(),
          }).eq('id', j.id)
          failed++
        }
      }
    }
    return { done, skipped, failed }
  })

  await step('cleanup', async () => {
    const { error } = await db.from('ai_jobs').delete().in('status', ['done', 'skipped', 'failed']).lt('updated_at', new Date(Date.now() - 7 * 86400_000).toISOString())
    if (error) throw error
    // Jobs stuck in 'running' (function timed out) go back to the queue.
    await db.from('ai_jobs').update({ status: 'pending', updated_at: new Date().toISOString() }).eq('status', 'running').lt('updated_at', new Date(Date.now() - 15 * 60_000).toISOString())
    return 'ok'
  })
  return out
}

async function accountsWith(db: DB, column: 'summary_auto' | 'coaching_enabled'): Promise<string[]> {
  const { data, error } = await db.from('ai_crm_settings').select('user_id').eq('enabled', true).eq(column, true).limit(500)
  if (error) throw error
  return ((data || []) as { user_id: string }[]).map(r => r.user_id)
}

async function allowed(db: DB, userId: string) {
  const { getUserPlanOrThrow } = await import('@/lib/middleware')
  return { access: accessFromPlan(await getUserPlanOrThrow(userId)), settings: await loadSettings(db, userId) }
}

async function queueAutoSummaries(db: DB): Promise<number> {
  let queued = 0
  const since = new Date(Date.now() - 20 * 60_000).toISOString()
  for (const userId of await accountsWith(db, 'summary_auto')) {
    const { access, settings } = await allowed(db, userId)
    if (!access.autoSummary || !featureOn(access, settings, 'summary')) continue
    const { data } = await db.from('conversation_assignments').select('contact_id, instance_id, updated_at')
      .eq('owner_id', userId).eq('status', 'resolved').gte('updated_at', since).limit(50)
    for (const conv of (data || []) as { contact_id: string; instance_id: string | null; updated_at: string }[]) {
      const { data: last } = await db.from('ai_summaries').select('created_at').eq('user_id', userId).eq('contact_id', conv.contact_id)
        .order('created_at', { ascending: false }).limit(1)
      const lastAt = (last?.[0] as { created_at?: string } | undefined)?.created_at
      if (lastAt && lastAt >= conv.updated_at) continue
      const { data: owner } = await db.from('users').select('language').eq('id', userId).maybeSingle()
      await enqueueJob(db, { userId, kind: 'summary', dedupeKey: `summary:${conv.contact_id}`, payload: { contact_id: conv.contact_id, instance_id: conv.instance_id, lang: (owner as { language?: string } | null)?.language || null } })
      queued++
    }
  }
  return queued
}

async function queueCoaching(db: DB): Promise<number> {
  let queued = 0
  const { unscoredReplies } = await import('./coaching')
  const today = new Date(); today.setUTCHours(0, 0, 0, 0)
  for (const userId of await accountsWith(db, 'coaching_enabled')) {
    const { access, settings } = await allowed(db, userId)
    if (!featureOn(access, settings, 'coaching')) continue
    const { count } = await db.from('ai_reply_scores').select('id', { count: 'exact', head: true }).eq('user_id', userId).gte('created_at', today.toISOString())
    const room = Math.max(0, settings.coaching_daily_cap - (count || 0))
    if (!room) continue
    for (const id of await unscoredReplies(db, userId, 3, Math.min(room, 30))) {
      await enqueueJob(db, { userId, kind: 'score_reply', dedupeKey: `score:${id}`, payload: { message_id: id }, runAt: new Date(Date.now() + 60_000) })
      queued++
    }
  }
  return queued
}
