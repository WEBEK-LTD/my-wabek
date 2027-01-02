import { smartSend, smartSendWAWeb } from '@/lib/wa-smart-send'
import { supabaseAdmin } from './supabase'
import { isMissingDbObject, warnMissingOnce } from './db-compat'
import { isPlanExpired } from './middleware'
import { anyKeywordMatches, isMediaPlaceholder, splitList } from './bot-text'
import { botRepliesRateLimited, createPlanCheck, isWAWebInstance, PlanCheck } from './bot-guard'
import { enqueueBotJob } from './bot-jobs'
import { finishKbAnswer, kbForMessage } from './crm-support/kb'
import { channelTargetOf, messageScopeColumn } from './channels/bot-target'
import { getAIClient, isTimeoutError } from './ai-client'
import { setAiPause } from './ai-crm/pause'
import { lastStaffReply, lookAgain, resumeAi, staffTurn, staffWaitMinutes, threadOf, withoutCurrent } from './ai-crm/staff'
import { insertCodedNotification } from './notification-codes'

// ── Cost guards ───────────────────────────────────────────────────────────────
export const AI_MAX_TOKENS_CAP = 500
export const AI_DEFAULT_MAX_TOKENS = 300

export function clampMaxTokens(v: unknown, fallback = AI_DEFAULT_MAX_TOKENS): number {
  const n = Math.floor(Number(v))
  if (!Number.isFinite(n) || n <= 0) return Math.min(fallback, AI_MAX_TOKENS_CAP)
  return Math.min(Math.max(n, 16), AI_MAX_TOKENS_CAP)
}

export function clampTemperature(v: unknown, fallback = 0.7): number {
  const n = Number(v)
  if (!Number.isFinite(n)) return fallback
  return Math.min(Math.max(n, 0), 1.5)
}

/** Per-user daily cap on interactive AI calls (ai/test, campaign generator, support AI reply). */
export function aiUserDailyLimit(): number {
  const n = parseInt(process.env.AI_USER_DAILY_LIMIT || '', 10)
  return Number.isFinite(n) && n > 0 ? n : 100
}

/**
 * Atomically consumes one unit of the user's daily AI quota (migration 026,
 * `consume_ai_quota`). Returns false when the cap is reached. If the function
 * is not deployed yet we allow the call (and log) rather than break AI
 * features before the migration is applied; any other DB error denies.
 */
export async function consumeAiQuota(userId: string): Promise<boolean> {
  const db = supabaseAdmin()
  const { data, error } = await db.rpc('consume_ai_quota', { p_user: userId, p_limit: aiUserDailyLimit() })
  if (error) {
    // Function or ai_usage_daily missing (migration 026 not applied) → allow.
    const missing = isMissingDbObject(error)
    if (missing) warnMissingOnce('consume_ai_quota()', error)
    else console.error(`[AI] consume_ai_quota error code=${error.code}`)
    return missing
  }
  return data === true
}

// Provider, key and client live in lib/ai-client.ts.
export { getAIConfig, getAIClient } from './ai-client'
export type { AIClientConfig } from './ai-client'

type ChatTurn = { role: 'user' | 'assistant'; content: string }

/**
 * Recent conversation with this contact ON THIS NUMBER (oldest first), for
 * the AI prompt. Media placeholders ("[image]") are left out, and the message
 * being answered (already stored by the webhook) is removed — the caller
 * appends it as the final user turn.
 */
async function getHistory(userId: string, contactId: string | null, phone: string, instanceId: string, current: string, scope: 'instance_id' | 'channel_account_id' = 'instance_id'): Promise<ChatTurn[]> {
  try {
    const db = supabaseAdmin()
    let cid = contactId
    if (!cid) {
      const { data: contact } = await db.from('contacts').select('id').eq('user_id', userId).eq('phone', phone).maybeSingle()
      cid = contact?.id || null
    }
    if (!cid) return []
    const { data: msgs } = await db.from('messages').select('direction, content')
      .eq('user_id', userId).eq('contact_id', cid).eq(scope, instanceId)
      .not('content', 'is', null)
      .order('created_at', { ascending: false }).limit(12)
    if (!msgs?.length) return []
    const turns: ChatTurn[] = msgs.reverse()
      .filter((m: { content: string | null }) => String(m.content || '').trim() && !isMediaPlaceholder(m.content))
      .map((m: { direction: string; content: string | null }) => ({
        role: (m.direction === 'inbound' ? 'user' : 'assistant') as ChatTurn['role'],
        content: String(m.content || '').slice(0, 2000),
      }))
    return withoutCurrent(turns, current, t => (t.role === 'user' ? t.content : null)).slice(-10)
  } catch { return [] }
}

/** Plan quota for AI auto-replies this month (`used` = replies counted on ai_settings). */
export async function checkAILimit(userId: string) {
  const db = supabaseAdmin()
  const { data: user } = await db.from('users').select('plan_id, plan_expires_at, trial_ends_at').eq('id', userId).single()
  const { data: settings } = await db.from('ai_settings').select('replies_this_month').eq('user_id', userId)
  const used = (settings || []).reduce((s: number, r: { replies_this_month: number | null }) => s + (r.replies_this_month || 0), 0)
  if (!user?.plan_id || isPlanExpired(user)) return { allowed: false, used, limit: 0 }
  const { data: plan } = await db.from('plans').select('max_ai_replies, name').eq('id', user.plan_id).single()
  const limit = (plan?.max_ai_replies as number | null) ?? 0
  if (limit === 0) return { allowed: false, used, limit: 0 }
  return { allowed: limit === -1 || used < limit, used, limit }
}

/** Atomic increment of the AI reply counter (migration 026). Falls back to read-modify-write if missing. */
export async function incrementAiUsage(userId: string, settingsId: string, current: number) {
  const db = supabaseAdmin()
  const { error } = await db.rpc('increment_ai_usage', { p_user: userId, p_settings_id: settingsId })
  if (error) {
    if (isMissingDbObject(error)) warnMissingOnce('increment_ai_usage()', error)
    else console.error(`[AI] increment_ai_usage error code=${error.code} — falling back`)
    await db.from('ai_settings').update({ replies_this_month: (current || 0) + 1, updated_at: new Date().toISOString() }).eq('id', settingsId).eq('user_id', userId)
  }
}

/**
 * AI settings of THIS number. ai_settings.instance_id is required (one row
 * per number, no account-wide row), so a number without its own enabled row
 * never borrows another number's assistant.
 */
export async function loadInstanceAISettings(userId: string, instanceId: string): Promise<Record<string, any> | null> {
  try {
    const { data, error } = await supabaseAdmin().from('ai_settings').select('*')
      .eq('user_id', userId).eq('instance_id', instanceId).maybeSingle()
    if (error) return null
    return data || null
  } catch {
    return null
  }
}

export const DEFAULT_ESCALATION_KEYWORDS = 'agent,human,انسان,موظف,بشري'

/** Words that hand the customer to the team: the default ones until the number has its own list, which may be empty. */
export const escalationWords = (s: { escalation_keywords?: string | null }) => splitList(s.escalation_keywords ?? DEFAULT_ESCALATION_KEYWORDS)

// The model call needs this much of the request's budget to be worth trying
// inline; otherwise the reply is handed to the scheduler.
const AI_MIN_INLINE_MS = 4000
const AI_SEND_RESERVE_MS = 1500

export async function processAIReply(params: {
  userId: string
  instanceId: string
  instance: Record<string, unknown>
  from: string
  message: string
  contactName?: string
  contactId?: string | null
  /** Time budget of the calling request (ms epoch). */
  deadline?: number
  planCheck?: PlanCheck
  /** Hand the reply to the scheduler when it does not fit in the budget (default true). */
  allowQueue?: boolean
  /** Scheduled run: skip if someone (agent or bot) already replied after this time. */
  repliedSinceSkip?: string
  /** Scheduled run after the customer waited for the team (lib/ai-crm/staff.ts): `message` is read from the conversation. */
  afterStaff?: boolean
  /** Settings already loaded by the caller. */
  settings?: Record<string, any> | null
  /**
   * The CRM AI sales agent step (lib/channels/bot-routing AiMode): 'default'
   * agent when configured else the plain reply (WhatsApp); 'only' agent, never
   * the plain reply; 'skip' plain reply only.
   */
  agentMode?: 'default' | 'only' | 'skip'
}): Promise<boolean> {
  const { userId, instanceId, instance, from, contactName, contactId } = params
  let message = params.message
  const db = supabaseAdmin()
  const allowQueue = params.allowQueue !== false
  const agentMode = params.agentMode || 'default'
  // Channel conversation (lib/channels/bots.ts): its own message thread and send path.
  const target = channelTargetOf(instance)
  const scope = messageScopeColumn(instance)

  // 1. This number's own AI settings
  const settings = params.settings !== undefined ? params.settings : await loadInstanceAISettings(userId, instanceId)
  if (!settings || !settings.is_enabled) {
    console.log(`[AI] SKIP: AI not enabled for instance ${instanceId}`)
    return false
  }

  // 2. Nothing to answer: a bare media placeholder ("[image]", "[audio]" …)
  if (!params.afterStaff && (isMediaPlaceholder(message) || !message.trim())) {
    console.log(`[AI] SKIP: media / empty message`)
    return false
  }

  // 3. Plan: AI feature + monthly quota
  const planCheck = params.planCheck || createPlanCheck()
  if (!(await planCheck(userId, 'allow_ai'))) { console.log(`[AI] SKIP: plan has no AI`); return false }
  const { allowed, used, limit } = await checkAILimit(userId)
  if (!allowed) {
    console.log(`[AI] SKIP: limit reached used=${used} limit=${limit}`)
    return false
  }

  // 4. Contact opt-out
  if (contactId) {
    const { data: ct } = await db.from('contacts').select('ai_opted_out').eq('id', contactId).eq('user_id', userId).maybeSingle()
    if (ct?.ai_opted_out) { console.log(`[AI] SKIP: contact opted out`); return false }
  }

  // 4a. A person of the team has this conversation: quiet, unless the customer waited too long for them.
  const thread = contactId ? threadOf(userId, contactId, instanceId, instance) : null
  const startedAt = new Date()
  let takesOver = false
  if (thread) {
    const turn = await staffTurn(db, thread, { minutes: staffWaitMinutes(settings), waited: !!params.afterStaff })
    if (turn.act === 'wait') await lookAgain(db, thread, { until: turn.until, instance, from, contactName, agentMode: params.agentMode })
    if (turn.act !== 'answer') { console.log(`[AI] SKIP: the team has this conversation (${turn.act})`); return false }
    if (turn.text) message = turn.text
    takesOver = !!turn.held
  }
  /** Somebody of the team answered while the AI was writing. */
  const staffCameFirst = async () => !!thread && !!(await lastStaffReply(db, thread, startedAt.toISOString()))
  /** The AI answered after the wait: it goes on until the team writes again. */
  const tookOver = async () => { if (thread && takesOver) await resumeAi(db, thread, startedAt).catch(e => console.error('[AI] take-over not saved:', e?.message)) }

  // 4b. CRM AI sales agent (lib/ai-crm/agent.ts): when this number has an
  // enabled agent it REPLACES the plain reply below — one AI per message.
  if (agentMode !== 'skip') {
    if (params.repliedSinceSkip && contactId) {
      const { count } = await db.from('messages').select('id', { count: 'exact', head: true })
        .eq('user_id', userId).eq(scope, instanceId).eq('contact_id', contactId)
        .eq('direction', 'outbound').gte('created_at', params.repliedSinceSkip)
      if ((count ?? 0) > 0) { console.log(`[AI] SKIP: conversation already answered`); return false }
    }
    const { runAgentTurn } = await import('./ai-crm/agent')
    const agent = await runAgentTurn({
      userId, instanceId, instance, from, message, contactId: contactId || null, contactName,
      deadline: params.deadline, allowQueue, aiSettings: settings, staffCameFirst,
    })
    if (agent) {
      if (agent.queue) return await queueAIReply(params)
      if (agent.sent) { await tookOver(); await incrementAiUsage(userId, settings.id, settings.replies_this_month) }
      return agent.sent
    }
    if (agentMode === 'only') { console.log(`[AI] SKIP: agent-only channel and no agent answered`); return false }
  }

  // 5. Escalation (comma or Arabic comma separated; normalised whole words)
  const escWords = escalationWords(settings)
  if (anyKeywordMatches(message, escWords)) {
    console.log(`[AI] escalation triggered`)
    if (contactId) await setAiPause(db, userId, contactId, 'explicit_request').catch(e => console.error('[AI] pause failed:', e?.message))
    await insertCodedNotification({
      userId, type: 'warning', code: 'ai_handoff', params: { name: contactName || from },
      title: '👤 Customer requested human agent', body: `${contactName || from} wants a human`, link: contactId ? `/dashboard/chat?contact=${contactId}` : '/dashboard/chat',
    })
    return false
  }

  // 6. Anti ping-pong (another bot / auto-responder on the other side)
  if (await botRepliesRateLimited(userId, instanceId, contactId, 'ai_assistant', scope)) return false

  // 7. Budget: the model call must finish before the webhook answers.
  let timeoutMs = 20000
  let maxRetries = 1
  if (params.deadline) {
    const remaining = params.deadline - Date.now() - AI_SEND_RESERVE_MS
    if (remaining < AI_MIN_INLINE_MS) {
      if (allowQueue && await queueAIReply(params)) return true
      if (remaining < 1500) {
        if (!allowQueue) throw new Error('No time left for the AI reply') // the job runner tries again
        return false
      }
    }
    timeoutMs = Math.max(1000, Math.min(timeoutMs, remaining))
    maxRetries = 0
  }

  const history = await getHistory(userId, contactId || null, from, instanceId, message, scope)
  const basePrompt: string = settings.system_prompt || `You are a helpful customer support assistant for ${settings.company_name || 'our company'}. Be friendly, concise. Reply in the same language the customer uses.`
  // Knowledge base (CRM support): relevant articles with [KBn] citations.
  const kb = await kbForMessage(userId, message).catch(() => null)
  const systemPrompt = kb?.context ? `${basePrompt}\n\n${kb.context}` : basePrompt

  let ai: Awaited<ReturnType<typeof getAIClient>>
  try {
    ai = await getAIClient({ maxRetries, timeoutMs })
  } catch (e: any) {
    console.error(`[AI] init error: ${e.message}`)
    return false
  }

  let aiReply: string | undefined
  try {
    const completion = await ai.client.chat.completions.create({
      model: ai.model,
      max_tokens: clampMaxTokens(settings.max_tokens),
      temperature: clampTemperature(settings.temperature),
      messages: [
        { role: 'system' as const, content: systemPrompt },
        ...history,
        { role: 'user' as const, content: message.slice(0, 4000) },
      ],
    })
    aiReply = completion.choices[0]?.message?.content?.trim() ?? undefined
  } catch (e: any) {
    console.error(`[AI] error: ${e.message}`)
    // Out of time: the scheduler tries again, and the job runner retries a scheduled reply.
    if (params.deadline && isTimeoutError(e)) {
      if (allowQueue) return await queueAIReply(params)
      throw e
    }
    return false
  }

  if (!aiReply) { console.log(`[AI] empty reply from the model`); return false }
  aiReply = finishKbAnswer(aiReply, kb)

  // Scheduled run: someone answered meanwhile → do not send a stale reply.
  if (params.repliedSinceSkip && contactId) {
    const { count } = await db.from('messages').select('id', { count: 'exact', head: true })
      .eq('user_id', userId).eq(scope, instanceId).eq('contact_id', contactId)
      .eq('direction', 'outbound').gte('created_at', params.repliedSinceSkip)
    if ((count ?? 0) > 0) { console.log(`[AI] SKIP: conversation already answered`); return false }
  }

  if (await staffCameFirst()) { console.log(`[AI] SKIP: the team answered meanwhile`); return false }

  // 8. Send via WhatsApp (or the conversation's channel)
  try {
    if (target) {
      const { sendBotTextOnChannel } = await import('./channels/bots')
      const r = await sendBotTextOnChannel({ ownerId: userId, target, text: aiReply, source: 'ai_assistant' })
      if (!r.ok) { console.error(`[AI] channel send failed: ${r.error}`); return false }
    } else if (isWAWebInstance(instance)) {
      // Guarded send (plan limit / opt-out); smartSendWAWeb persists the row.
      const r = await smartSendWAWeb({ userId, instanceId, to: from, text: aiReply, contactId: contactId || null, source: 'ai_assistant' })
      if (r.error && !r.messageId) {
        console.error(`[AI] send failed: ${r.error}`)
        return false
      }
    } else {
      // smartSend persists the outbound message itself — no second insert.
      const r = await smartSend({ userId, instanceId, phoneNumberId: instance.phone_number_id as string, accessToken: instance.access_token as string, to: from, text: aiReply, contactId: contactId || null, templateKey: 'AI_FOLLOWUP', templateLanguage: 'en', source: 'ai_assistant' })
      if (r.error && !r.messageId) {
        console.error(`[AI] send failed: ${r.error}`)
        return false
      }
    }
  } catch (e: any) {
    console.error(`[AI] send error: ${e?.message || String(e)}`)
    return false
  }

  await tookOver()

  // 9. Increment counter (atomic)
  await incrementAiUsage(userId, settings.id, settings.replies_this_month)

  console.log(`[AI] DONE`)
  return true
}

/** Hand an AI reply to the scheduler (bot_scheduled_jobs). True when queued. */
async function queueAIReply(p: { userId: string; instanceId: string; instance?: Record<string, unknown>; from: string; message: string; contactName?: string; contactId?: string | null; agentMode?: string }): Promise<boolean> {
  // Channel conversation: no WhatsApp number on the job; the runner rebuilds the target from the conversation.
  const target = channelTargetOf(p.instance)
  const id = await enqueueBotJob({
    userId: p.userId, instanceId: target ? null : p.instanceId, kind: 'ai_reply',
    payload: {
      from: p.from, message: p.message.slice(0, 4000), contact_id: p.contactId || null, contact_name: p.contactName || null, queued_at: new Date().toISOString(),
      ...(target ? { channel_conversation_id: target.conversationId, agent_mode: p.agentMode || 'default' } : {}),
    },
    runAt: new Date(),
  })
  if (id) console.log(`[AI] reply queued for the scheduler (out of webhook time)`)
  return !!id
}
