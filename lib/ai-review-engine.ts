/**
 * AI Quality Review Engine (Team → AI reviews)
 * Uses the platform's AI provider (lib/ai-client.ts) to score team members.
 * READ-ONLY: never sends messages or interacts with customers.
 *
 * What is waiting for a review comes from the messages (ai_review_pending(),
 * migration 395): replies a person wrote after the end of the contact's last
 * completed review. The hourly scheduler waits until the chat has been quiet
 * for a while; "review now" on the page does not wait.
 */

import { v4 as uuidv4 } from 'uuid'
import { supabaseAdmin } from './supabase'
import { isMissingDbObject, warnMissingOnce } from './db-compat'
import { getAIClient, getAIConfig, isTimeoutError } from './ai-client'
import { CONTEXT_MESSAGES, buildReviewInput, parseReview, reviewSystemPrompt, writtenBy, type ReviewMessage } from './ai-review-core'

// JSONB values come back as JSON strings — strip outer quotes.
// (Semantics intentionally unchanged from the original helper, including
// returning non-strings for e.g. 'true', so stored settings mean the same.)
function jsonVal(v: any): any {
  if (!v) return ''
  try { return JSON.parse(v) } catch { return v }
}

interface AISettings {
  provider: string
  maxMessages: number
  dailyLimit: number
  quietHours: number
  enabled: boolean
}

interface PendingRow {
  owner_id: string
  contact_id: string
  first_reply_at: string
  last_reply_at: string
  reviewed_to: string | null
  next_version: number
  retry_id: string | null
  attempts: number
  calls_today: number
  on_demand_today: number
  total: number
  untried: number
}

const LOOKBACK_DAYS = 60          // older replies are never reviewed
const MAX_FAILURES = 3            // the scheduler then leaves the chat alone for a day
const STALE_AFTER_MS = 5 * 60_000 // a run that was cut off (same limit in ai_review_pending)
const AI_TIMEOUT_MS = 20_000
const MANUAL_BATCH = 3            // chats per "review now" request; the page asks again until none is left
const SCHEDULED_BATCH = 5
const RUN_TIME_BUDGET_MS = 22_000
const MIN_BATCH_MS = 8_000        // do not start another batch with less time than this
/** What one account can use of the daily limit with "review now", so the others keep theirs. */
const ownerShare = (dailyLimit: number) => Math.min(dailyLimit, Math.max(10, Math.ceil(dailyLimit / 4)))

const num = (v: unknown, fallback: number) => {
  const n = parseFloat(String(jsonVal(v)))
  return Number.isFinite(n) ? n : fallback
}

async function getAISettings(): Promise<AISettings> {
  const [{ data }, ai] = await Promise.all([
    supabaseAdmin().from('system_settings').select('key, value')
      .in('key', ['ai_reviews_enabled', 'ai_max_messages', 'ai_daily_limit', 'ai_inactivity_hours']),
    getAIConfig(),
  ])
  const s: Record<string, unknown> = {}
  for (const row of data || []) s[row.key] = row.value
  return {
    provider:    ai?.provider || '',
    maxMessages: Math.min(Math.max(Math.floor(num(s['ai_max_messages'], 100)), 2), 200),
    dailyLimit:  num(s['ai_daily_limit'], 500) || 500,
    quietHours:  num(s['ai_inactivity_hours'], 2) || 2,
    enabled:     String(jsonVal(s['ai_reviews_enabled'])) === 'true' && !!ai,
  }
}

/** The provider itself is failing (key, balance, rate limit, outage), not this conversation. */
class ProviderError extends Error {}

async function callAI(system: string, user: string, opts: { maxTokens: number; timeoutMs: number }): Promise<string> {
  const { client, model } = await getAIClient({ timeoutMs: opts.timeoutMs, maxRetries: 0 })
  const answer = await client.chat.completions.create({
    model, temperature: 0.3, max_tokens: opts.maxTokens, response_format: { type: 'json_object' },
    messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
  }).catch(e => {
    // 400 / 413 / 422 are about this request; anything else is about the provider.
    throw isTimeoutError(e) || [400, 413, 422].includes(e?.status) ? e : new ProviderError(e?.message || 'The AI service cannot be reached')
  })
  const text = answer.choices?.[0]?.message?.content
  if (!text) throw new Error(`The AI service returned an empty answer (${answer.choices?.[0]?.finish_reason || 'no reason given'})`)
  return text
}

/** Chats waiting for a review; null while migration 395 is missing. */
async function pendingReviews(p: { ownerId?: string; quietBefore?: string; waitingSince?: string; maxFailures?: number; limit: number }): Promise<PendingRow[] | null> {
  const { data, error } = await supabaseAdmin().rpc('ai_review_pending', {
    p_owner: p.ownerId ?? null,
    p_since: new Date(Date.now() - LOOKBACK_DAYS * 86400_000).toISOString(),
    p_quiet_before: p.quietBefore ?? null,
    p_max_failures: p.maxFailures ?? null,
    p_limit: p.limit,
    p_waiting_since: p.waitingSince ?? null,
  })
  if (error) {
    if (isMissingDbObject(error)) { warnMissingOnce('ai_review_pending()', error); return null }
    throw new Error(`ai_review_pending: ${error.message}`)
  }
  return (data || []) as PendingRow[]
}

/** How many chats of the account wait, and how many of them did not just fail. Null while migration 395 is missing. */
async function waitingCounts(ownerId: string, waitingSince?: string): Promise<{ remaining: number; untried: number } | null> {
  const rows = await pendingReviews({ ownerId, waitingSince, limit: 1 })
  return rows && { remaining: Number(rows[0]?.total || 0), untried: Number(rows[0]?.untried || 0) }
}

const staleBefore = () => new Date(Date.now() - STALE_AFTER_MS).toISOString()

/** Chats of the account that are being reviewed right now. */
async function runningCount(ownerId: string): Promise<number> {
  const { count } = await supabaseAdmin().from('ai_reviews').select('id', { count: 'exact', head: true })
    .eq('owner_id', ownerId).in('status', ['processing', 'pending']).gte('created_at', staleBefore())
  return count || 0
}

/** Reviews left "processing" by a run that was cut off can be tried again. */
async function releaseStale(ownerId?: string): Promise<void> {
  let q = supabaseAdmin().from('ai_reviews')
    .update({ status: 'failed', error: 'The review was interrupted' })
    .in('status', ['processing', 'pending'])
    .lt('created_at', staleBefore())
  if (ownerId) q = q.eq('owner_id', ownerId)
  const { error } = await q
  if (error) console.error('[ai-review] releasing interrupted reviews failed:', error.message)
}

/** partial = reviewed, but the chat is longer than one review and has replies left. */
type Outcome = 'completed' | 'partial' | 'failed' | 'timeout' | 'provider_error' | 'skipped'

const MESSAGE_COLUMNS = 'direction, content, type, created_at, meta'

/** Review one chat: from the first unreviewed reply on, with the messages before it as context. */
async function reviewOne(row: PendingRow, settings: AISettings, deadline: number, onDemand: boolean): Promise<Outcome> {
  const db = supabaseAdmin()
  const contextLimit = Math.min(CONTEXT_MESSAGES, Math.floor(settings.maxMessages / 3))
  // A failed send never reached the customer.
  const chat = () => db.from('messages').select(MESSAGE_COLUMNS)
    .eq('user_id', row.owner_id).eq('contact_id', row.contact_id).or('status.is.null,status.neq.failed')

  const [before, after, contact] = await Promise.all([
    chat().lt('created_at', row.first_reply_at).order('created_at', { ascending: false }).limit(contextLimit),
    chat().gte('created_at', row.first_reply_at).order('created_at', { ascending: true }).limit(settings.maxMessages - contextLimit),
    db.from('contacts').select('name, phone').eq('id', row.contact_id).eq('user_id', row.owner_id).maybeSingle(),
  ])
  if (before.error || after.error) throw new Error((before.error || after.error)!.message)
  const context = ((before.data || []) as ReviewMessage[]).reverse()
  const messages = (after.data || []) as ReviewMessage[]
  if (!messages.length) return 'skipped'

  // Only the owner or the owner's sub-accounts count as members
  const senders = [...new Set([...context, ...messages].map(writtenBy).filter(Boolean) as string[])]
  const { data: people } = await db.from('users')
    .select('id, name, email, sub_account_of, language').in('id', [...new Set([row.owner_id, ...senders])])
  const members: Record<string, string> = {}
  for (const u of people || []) {
    if (u.id === row.owner_id || u.sub_account_of === row.owner_id) members[u.id] = u.name || u.email || u.id
  }
  const input = buildReviewInput({
    context, messages, reviewedTo: row.reviewed_to, members,
    customer: contact.data?.name || contact.data?.phone || 'Unknown',
  })
  if (!input.memberIds.length) return 'skipped'

  // Claim: a new row (its number is unique per contact) or the failed one. Whoever
  // comes second gets nothing back and leaves the chat to the other run.
  const now = new Date().toISOString()
  const end = messages[messages.length - 1].created_at
  const range = {
    message_range_start: (context.find(m => !row.reviewed_to || Date.parse(m.created_at) > Date.parse(row.reviewed_to)) || messages[0]).created_at,
    message_range_end: end,
    message_count: input.messageCount,
    status: 'processing',
    ai_provider: settings.provider,
    attempts: Math.min(row.attempts + 1, 1000),
    calls: Math.min(row.calls_today + 1, 1000),
    calls_on_demand: Math.min(row.on_demand_today + Number(onDemand), 1000),
    error: null,
    created_at: now,
  }
  const claim = row.retry_id
    ? await db.from('ai_reviews').update(range).eq('id', row.retry_id).eq('status', 'failed').select('id')
    : await db.from('ai_reviews').insert({
        id: uuidv4(), owner_id: row.owner_id, contact_id: row.contact_id,
        conversation_key: `${row.owner_id}:${row.contact_id}`, review_version: row.next_version, ...range,
      }).select('id')
  if (claim.error && claim.error.code !== '23505') throw new Error(claim.error.message)
  const reviewId = claim.data?.[0]?.id as string | undefined
  if (!reviewId) return 'skipped'

  const timeoutMs = Math.max(1000, Math.min(AI_TIMEOUT_MS, deadline - Date.now()))
  try {
    const language = (people || []).find(u => u.id === row.owner_id)?.language
    const raw = await callAI(reviewSystemPrompt(language), input.userTurn, {
      maxTokens: Math.min(4000, 1300 + 700 * input.memberIds.length), timeoutMs,
    })
    const review = parseReview(raw, members, input.replies)

    if (row.retry_id) await db.from('ai_review_items').delete().eq('review_id', reviewId)
    const { error: itemsErr } = await db.from('ai_review_items')
      .insert(review.items.map(i => ({ id: uuidv4(), review_id: reviewId, owner_id: row.owner_id, ...i })))
    if (itemsErr) throw new Error(itemsErr.message)

    const { error: doneErr } = await db.from('ai_reviews').update({
      overall_summary: review.summary,
      overall_score:   review.score,
      status:          'completed',
      reviewed_at:     new Date().toISOString(),
    }).eq('id', reviewId)
    if (doneErr) throw new Error(doneErr.message)

    console.log(`[ai-review] Review completed for contact ${row.contact_id}, version ${row.next_version}`)
    return Date.parse(end) < Date.parse(row.last_reply_at) ? 'partial' : 'completed'
  } catch (err: any) {
    const provider = err instanceof ProviderError
    const timedOut = isTimeoutError(err)
    const reason = timedOut ? 'The AI service took too long' : String(err?.message || err)
    console.error('[ai-review] Review failed:', reason)
    await db.from('ai_reviews').update({
      status: 'failed', error: reason.slice(0, 500),
      // An outage, or an answer we did not wait for long enough, says nothing about
      // this chat: it must not end up skipped for a day.
      ...(provider || (timedOut && timeoutMs < AI_TIMEOUT_MS) ? { attempts: row.attempts } : {}),
      ...(provider && row.calls_today ? { calls: row.calls_today, calls_on_demand: row.on_demand_today } : {}),
    }).eq('id', reviewId)
    return provider ? 'provider_error' : timedOut ? 'timeout' : 'failed'
  }
}

async function reviewBatch(rows: PendingRow[], settings: AISettings, deadline: number, onDemand = false): Promise<Outcome[]> {
  const outcomes = await Promise.all(rows.map(r => reviewOne(r, settings, deadline, onDemand).catch((err): Outcome => {
    console.error('[ai-review] conversation error:', err?.message)
    return 'failed'
  })))
  // No chat of the batch got its answer in time: that is the provider, not the chats.
  const slow = rows.filter((_, i) => outcomes[i] === 'timeout')
  if (slow.length > 1 && slow.length === outcomes.filter(o => o !== 'skipped').length) {
    await Promise.all(slow.map(r => supabaseAdmin().from('ai_reviews').update({ attempts: r.attempts })
      .eq('owner_id', r.owner_id).eq('contact_id', r.contact_id).eq('review_version', r.next_version)))
    for (const r of slow) outcomes[rows.indexOf(r)] = 'provider_error'
  }
  await recordUsage()
  return outcomes
}

const today = () => new Date().toISOString().split('T')[0]

/** Model calls today, retries included: over all accounts, or those one account asked for with "review now". */
async function usedToday(ownerId?: string): Promise<number> {
  const calls = ownerId ? 'calls_on_demand' : 'calls'
  const reviews = () => {
    const q = supabaseAdmin().from('ai_reviews').select('calls, calls_on_demand', { count: 'exact' }).gte('created_at', `${today()}T00:00:00.000Z`)
    return ownerId ? q.eq('owner_id', ownerId).gt(calls, 0) : q
  }
  const [all, retried] = await Promise.all([reviews().limit(1), reviews().gt(calls, 1)])
  return (all.count || 0) + (retried.data || []).reduce((n, r) => n + r[calls] - 1, 0)
}

/** Daily counter shown in Admin → AI settings. */
async function recordUsage(): Promise<void> {
  await supabaseAdmin().from('system_settings')
    .upsert({ key: `ai_usage_${today()}`, value: JSON.stringify(String(await usedToday())) }, { onConflict: 'key' })
}

// ── The page: Team → AI reviews ──────────────────────────────────────────────

export interface ReviewQueue { enabled: boolean; pending: number; running: number; quiet_hours: number }

/** What the owner sees above the list. Null when it cannot be told (migration 395 missing). */
export async function getReviewQueue(ownerId: string): Promise<ReviewQueue | null> {
  try {
    const [settings, waiting, running] = await Promise.all([getAISettings(), waitingCounts(ownerId), runningCount(ownerId)])
    return waiting && { enabled: settings.enabled, pending: waiting.remaining, running, quiet_hours: settings.quietHours }
  } catch (err) {
    console.error('[ai-review] queue error:', (err as Error)?.message)
    return null
  }
}

export const reviewsEnabled = async (): Promise<boolean> => (await getAISettings()).enabled

export interface ReviewNowResult {
  /** limit = the daily limit (or this account's share of it) is used up; unavailable = migration 395 missing. */
  status: 'ok' | 'disabled' | 'limit' | 'provider_error' | 'unavailable'
  /** Chats with nothing left to review; `partial`: long ones that were reviewed up to a point. */
  reviewed: number
  partial: number
  failed: number
  /** Chats still waiting, and those of them that did not fail in the last 24 hours. */
  remaining: number
  untried: number
  /** Chats another run is reviewing at this moment. */
  running: number
}

/**
 * Review the account's waiting chats now, newest first: one batch per call. `began`: when the first call
 * was made. Replies written after that belong to the next run, or a busy chat would be reviewed in every batch.
 */
export async function reviewNow(ownerId: string, began?: string): Promise<ReviewNowResult> {
  const deadline = Date.now() + RUN_TIME_BUDGET_MS
  const result = (status: ReviewNowResult['status'], more: Partial<ReviewNowResult> = {}): ReviewNowResult =>
    ({ status, reviewed: 0, partial: 0, failed: 0, remaining: 0, untried: 0, running: 0, ...more })

  const settings = await getAISettings()
  if (!settings.enabled) return result('disabled')
  await releaseStale(ownerId)

  const [used, usedHere] = await Promise.all([usedToday(), usedToday(ownerId)])
  const room = Math.min(settings.dailyLimit - used, ownerShare(settings.dailyLimit) - usedHere)
  const rows = await pendingReviews({ ownerId, waitingSince: began, limit: Math.max(1, Math.min(MANUAL_BATCH, room)) })
  if (!rows) return result('unavailable')
  if (!rows.length) return result('ok', { running: await runningCount(ownerId) })
  const remaining = Number(rows[0].total)
  const untried = Number(rows[0].untried)
  if (room <= 0) return result('limit', { remaining, untried })

  // The new ones first; chats that failed today only once nothing else is left.
  const outcomes = await reviewBatch(rows.slice(0, untried || rows.length), settings, deadline, true)
  const reviewed = outcomes.filter(o => o === 'completed').length
  const partial = outcomes.filter(o => o === 'partial').length
  const failed = outcomes.filter(o => ['failed', 'timeout', 'provider_error'].includes(o)).length
  // The reviews are saved by now: a count that fails must not look like a failed run.
  const waiting = await waitingCounts(ownerId, began).catch(() => null)
  return result(outcomes.includes('provider_error') ? 'provider_error' : 'ok', {
    reviewed, partial, failed, running: await runningCount(ownerId),
    ...(waiting || { remaining: remaining - reviewed, untried: Math.max(0, untried - reviewed - failed) }),
  })
}

// ── The hourly scheduler ─────────────────────────────────────────────────────

const LAST_RUN_KEY = 'ai_review_last_run'

/**
 * Whether the admin's review interval (ai_review_interval_hours, /admin/ai-settings)
 * has elapsed since the last run. The scheduler calls us hourly, so intervals
 * below 1 h behave like 1 h. A few minutes of slack absorb scheduler jitter.
 */
async function reviewIntervalElapsed(): Promise<boolean> {
  const db = supabaseAdmin()
  const { data } = await db.from('system_settings')
    .select('key, value').in('key', ['ai_review_interval_hours', LAST_RUN_KEY])
  const map: Record<string, unknown> = {}
  for (const row of data || []) map[row.key] = row.value
  const interval = parseFloat(String(jsonVal(map['ai_review_interval_hours']) || '1'))
  if (!Number.isFinite(interval) || interval <= 1) return true
  const last = Date.parse(String(jsonVal(map[LAST_RUN_KEY]) || ''))
  if (!Number.isFinite(last)) return true
  return Date.now() - last >= interval * 3600_000 - 5 * 60_000
}

export type ReviewRunResult = 'disabled' | 'not_due' | 'ran'

// Called by the hourly scheduler
export async function runScheduledReviews(): Promise<ReviewRunResult> {
  const db = supabaseAdmin()
  const startedAt = Date.now()
  const deadline = startedAt + RUN_TIME_BUDGET_MS

  const settings = await getAISettings()
  if (!settings.enabled) return 'disabled'

  if (!(await reviewIntervalElapsed())) {
    console.log('[ai-review] review interval not elapsed yet — skipping this run')
    return 'not_due'
  }
  await db.from('system_settings').upsert({ key: LAST_RUN_KEY, value: JSON.stringify(new Date(startedAt).toISOString()) }, { onConflict: 'key' })
  await releaseStale()

  const quietBefore = new Date(startedAt - settings.quietHours * 3600_000).toISOString()
  const tried = new Set<string>()
  let needed = MIN_BATCH_MS
  while (deadline - Date.now() > needed) {
    const room = settings.dailyLimit - await usedToday()
    if (room <= 0) {
      console.log(`[ai-review] Daily limit reached (${settings.dailyLimit})`)
      break
    }
    // Each chat once per run: one that failed, or is reviewed in parts, comes back in the
    // list and waits for the next run. Ask for enough rows to get past those.
    const rows = await pendingReviews({ quietBefore, maxFailures: MAX_FAILURES, limit: SCHEDULED_BATCH + tried.size })
    if (!tried.size) console.log(`[ai-review] ${rows?.[0]?.total || 0} conversations to review`)
    const batch = (rows || []).filter(r => !tried.has(`${r.owner_id}:${r.contact_id}`)).slice(0, Math.min(SCHEDULED_BATCH, room))
    if (!batch.length) break
    for (const r of batch) tried.add(`${r.owner_id}:${r.contact_id}`)
    const batchStart = Date.now()
    const outcomes = await reviewBatch(batch, settings, deadline)
    if (outcomes.includes('provider_error')) break
    // Another batch only when it has as much time as the slowest one took.
    needed = Math.max(needed, Date.now() - batchStart + 2000)
  }
  return 'ran'
}
