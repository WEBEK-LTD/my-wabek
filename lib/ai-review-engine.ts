/**
 * AI Quality Review Engine (Team → AI reviews)
 * Uses DeepSeek (default) to analyze conversations and score team members.
 * READ-ONLY: never sends messages or interacts with customers.
 *
 * What is waiting for a review comes from the messages (ai_review_pending(),
 * migration 395): replies a person sent after the end of the contact's last
 * completed review. The hourly scheduler waits until the chat has been quiet
 * for a while; "review now" on the page does not wait.
 */

import { v4 as uuidv4 } from 'uuid'
import { supabaseAdmin } from './supabase'
import { isMissingDbObject, warnMissingOnce } from './db-compat'
import { CONTEXT_MESSAGES, buildReviewInput, parseReview, reviewSystemPrompt, senderOf, type ReviewMessage } from './ai-review-core'

// JSONB values come back as JSON strings — strip outer quotes.
// (Semantics intentionally unchanged from the original helper, including
// returning non-strings for e.g. 'true', so stored settings mean the same.)
function jsonVal(v: any): any {
  if (!v) return ''
  try { return JSON.parse(v) } catch { return v }
}

interface AISettings {
  provider: string
  apiKey: string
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
  total: number
}

const LOOKBACK_DAYS = 60          // older replies are never reviewed
const MAX_FAILURES = 3            // the scheduler then leaves the chat alone for a day
const STALE_AFTER_MS = 5 * 60_000 // a run that was cut off (same limit in ai_review_pending)
const AI_TIMEOUT_MS = 20_000
const MANUAL_BATCH = 3            // chats per "review now" request; the page asks again until none is left
const SCHEDULED_BATCH = 5
const RUN_TIME_BUDGET_MS = 22_000
const MIN_BATCH_MS = 8_000        // do not start another batch with less time than this

const num = (v: unknown, fallback: number) => {
  const n = parseFloat(String(jsonVal(v)))
  return Number.isFinite(n) ? n : fallback
}

// Load AI settings from system_settings table (not env vars)
async function getAISettings(): Promise<AISettings> {
  const db = supabaseAdmin()
  const { data } = await db.from('system_settings')
    .select('key, value')
    .in('key', ['ai_provider', 'ai_deepseek_api_key', 'ai_reviews_enabled', 'ai_max_messages', 'ai_daily_limit', 'ai_inactivity_hours'])

  const s: Record<string, unknown> = {}
  for (const row of data || []) s[row.key] = row.value

  const apiKey = String(jsonVal(s['ai_deepseek_api_key']) || '')
  return {
    provider:    String(jsonVal(s['ai_provider']) || 'deepseek'),
    apiKey,
    maxMessages: Math.min(Math.max(Math.floor(num(s['ai_max_messages'], 100)), 2), 200),
    dailyLimit:  num(s['ai_daily_limit'], 500) || 500,
    quietHours:  num(s['ai_inactivity_hours'], 2) || 2,
    enabled:     String(jsonVal(s['ai_reviews_enabled'])) === 'true' && !!apiKey,
  }
}

/** The provider itself is failing (key, balance, rate limit, outage), not this conversation. */
class ProviderError extends Error {}

// Call DeepSeek API (swappable for other providers)
async function callAI(settings: AISettings, system: string, user: string, opts: { maxTokens: number; timeoutMs: number }): Promise<string> {
  const endpoints: Record<string, string> = {
    deepseek: 'https://api.deepseek.com/v1/chat/completions',
    openai:   'https://api.openai.com/v1/chat/completions',
  }
  const models: Record<string, string> = {
    deepseek: 'deepseek-chat',
    openai:   'gpt-4o-mini',
  }

  const endpoint = endpoints[settings.provider] || endpoints.deepseek
  const model    = models[settings.provider]    || models.deepseek

  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs)
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      signal: ctrl.signal,
      headers: {
        'Content-Type':  'application/json',
        'Authorization': `Bearer ${settings.apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
        temperature: 0.3,
        max_tokens: opts.maxTokens,
        response_format: { type: 'json_object' },
      }),
    }).catch(e => { throw e?.name === 'AbortError' ? e : new ProviderError(`AI API unreachable: ${e?.message || e}`) })

    if (!response.ok) {
      const err = await response.text().catch(() => '')
      const text = `AI API error: ${response.status} ${err.slice(0, 200)}`
      // 400 / 413 / 422 are about this request; anything else is about the provider.
      throw [400, 413, 422].includes(response.status) ? new Error(text) : new ProviderError(text)
    }

    const data = await response.json()
    return data.choices?.[0]?.message?.content || '{}'
  } finally {
    clearTimeout(timer)
  }
}

/** Chats waiting for a review; null while migration 395 is missing. */
async function pendingReviews(p: { ownerId?: string; quietBefore?: string; maxFailures?: number; limit: number }): Promise<PendingRow[] | null> {
  const { data, error } = await supabaseAdmin().rpc('ai_review_pending', {
    p_owner: p.ownerId ?? null,
    p_since: new Date(Date.now() - LOOKBACK_DAYS * 86400_000).toISOString(),
    p_quiet_before: p.quietBefore ?? null,
    p_max_failures: p.maxFailures ?? null,
    p_limit: p.limit,
  })
  if (error) {
    if (isMissingDbObject(error)) { warnMissingOnce('ai_review_pending()', error); return null }
    throw new Error(`ai_review_pending: ${error.message}`)
  }
  return (data || []) as PendingRow[]
}

const pendingCount = async (ownerId: string): Promise<number | null> => {
  const rows = await pendingReviews({ ownerId, limit: 1 })
  return rows && Number(rows[0]?.total || 0)
}

/** Reviews left "processing" by a run that was cut off can be tried again. */
async function releaseStale(ownerId?: string): Promise<void> {
  let q = supabaseAdmin().from('ai_reviews')
    .update({ status: 'failed', error: 'The review was interrupted' })
    .in('status', ['processing', 'pending'])
    .lt('created_at', new Date(Date.now() - STALE_AFTER_MS).toISOString())
  if (ownerId) q = q.eq('owner_id', ownerId)
  const { error } = await q
  if (error) console.error('[ai-review] releasing interrupted reviews failed:', error.message)
}

type Outcome = 'completed' | 'failed' | 'provider_error' | 'skipped'

const MESSAGE_COLUMNS = 'direction, content, type, created_at, meta'

/** Review one chat: from the first unreviewed reply on, with the messages before it as context. */
async function reviewOne(row: PendingRow, settings: AISettings, deadline: number): Promise<Outcome> {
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
  const senders = [...new Set([...context, ...messages].map(senderOf).filter(Boolean) as string[])]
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
  const range = {
    message_range_start: (context.find(m => !row.reviewed_to || Date.parse(m.created_at) > Date.parse(row.reviewed_to)) || messages[0]).created_at,
    message_range_end: messages[messages.length - 1].created_at,
    message_count: input.messageCount,
    status: 'processing',
    ai_provider: settings.provider,
    attempts: Math.min(row.attempts + 1, 1000),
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

  try {
    const language = (people || []).find(u => u.id === row.owner_id)?.language
    const raw = await callAI(settings, reviewSystemPrompt(language), input.userTurn, {
      maxTokens: Math.min(4000, 1300 + 700 * input.memberIds.length),
      timeoutMs: Math.max(1000, Math.min(AI_TIMEOUT_MS, deadline - Date.now())),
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
    return 'completed'
  } catch (err: any) {
    const provider = err instanceof ProviderError
    const reason = err?.name === 'AbortError' ? 'The AI service took too long' : String(err?.message || err)
    console.error('[ai-review] Review failed:', reason)
    await db.from('ai_reviews').update({
      status: 'failed', error: reason.slice(0, 500),
      // An outage says nothing about this chat: it must not end up skipped for a day.
      ...(provider ? { attempts: row.attempts } : {}),
    }).eq('id', reviewId)
    return provider ? 'provider_error' : 'failed'
  }
}

async function reviewBatch(rows: PendingRow[], settings: AISettings, deadline: number): Promise<Outcome[]> {
  const outcomes = await Promise.all(rows.map(r => reviewOne(r, settings, deadline).catch((err): Outcome => {
    console.error('[ai-review] conversation error:', err?.message)
    return 'failed'
  })))
  await recordUsage()
  return outcomes
}

const today = () => new Date().toISOString().split('T')[0]

/** Model calls today, over all accounts. */
async function usedToday(): Promise<number> {
  const { count } = await supabaseAdmin().from('ai_reviews')
    .select('id', { count: 'exact', head: true }).gte('created_at', `${today()}T00:00:00.000Z`)
  return count || 0
}

/** Daily counter shown in Admin → AI settings. */
async function recordUsage(): Promise<void> {
  await supabaseAdmin().from('system_settings')
    .upsert({ key: `ai_usage_${today()}`, value: JSON.stringify(String(await usedToday())) }, { onConflict: 'key' })
}

// ── The page: Team → AI reviews ──────────────────────────────────────────────

export interface ReviewQueue { enabled: boolean; pending: number; quiet_hours: number }

/** What the owner sees above the list. Null when it cannot be told (migration 395 missing). */
export async function getReviewQueue(ownerId: string): Promise<ReviewQueue | null> {
  try {
    const [settings, pending] = await Promise.all([getAISettings(), pendingCount(ownerId)])
    return pending === null ? null : { enabled: settings.enabled, pending, quiet_hours: settings.quietHours }
  } catch (err) {
    console.error('[ai-review] queue error:', (err as Error)?.message)
    return null
  }
}

export interface ReviewNowResult {
  /** limit = the platform's daily limit is used up; unavailable = migration 395 missing. */
  status: 'ok' | 'disabled' | 'limit' | 'provider_error' | 'unavailable'
  reviewed: number
  failed: number
  remaining: number
}

/** Review the account's waiting chats now, newest first: one batch per call. */
export async function reviewNow(ownerId: string): Promise<ReviewNowResult> {
  const deadline = Date.now() + RUN_TIME_BUDGET_MS
  const result = (status: ReviewNowResult['status'], remaining = 0, reviewed = 0, failed = 0): ReviewNowResult => ({ status, reviewed, failed, remaining })

  const settings = await getAISettings()
  if (!settings.enabled) return result('disabled')
  await releaseStale(ownerId)

  const room = settings.dailyLimit - await usedToday()
  const rows = await pendingReviews({ ownerId, limit: Math.max(1, Math.min(MANUAL_BATCH, room)) })
  if (!rows) return result('unavailable')
  if (!rows.length) return result('ok')
  if (room <= 0) return result('limit', Number(rows[0].total))

  const outcomes = await reviewBatch(rows, settings, deadline)
  const of = (o: Outcome) => outcomes.filter(x => x === o).length
  return result(of('provider_error') ? 'provider_error' : 'ok', (await pendingCount(ownerId)) || 0, of('completed'), of('failed') + of('provider_error'))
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
  while (deadline - Date.now() > MIN_BATCH_MS) {
    const room = settings.dailyLimit - await usedToday()
    if (room <= 0) {
      console.log(`[ai-review] Daily limit reached (${settings.dailyLimit})`)
      break
    }
    const rows = await pendingReviews({ quietBefore, maxFailures: MAX_FAILURES, limit: Math.min(SCHEDULED_BATCH, room) })
    if (!tried.size) console.log(`[ai-review] ${rows?.[0]?.total || 0} conversations to review`)
    // A chat that failed in this run waits for the next one.
    const batch = (rows || []).filter(r => !tried.has(`${r.owner_id}:${r.contact_id}`))
    if (!batch.length) break
    for (const r of batch) tried.add(`${r.owner_id}:${r.contact_id}`)
    const outcomes = await reviewBatch(batch, settings, deadline)
    if (outcomes.includes('provider_error')) break
  }
  return 'ran'
}
