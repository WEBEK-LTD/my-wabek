import { smartSend, smartSendWAWeb } from '@/lib/wa-smart-send'
import { supabaseAdmin } from './supabase'
import { isMissingDbObject, warnMissingOnce } from './db-compat'
import { isPlanExpired } from './middleware'
import { anyKeywordMatches, isMediaPlaceholder, splitList } from './bot-text'
import { botRepliesRateLimited, createPlanCheck, isWAWebInstance, PlanCheck } from './bot-guard'
import { enqueueBotJob } from './bot-jobs'
import { finishKbAnswer, kbForMessage } from './crm-support/kb'
import { channelTargetOf, messageScopeColumn } from './channels/bot-target'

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

const AI_PROVIDERS: Record<string, { baseURL: string; defaultModel: string }> = {
  deepseek: { baseURL: 'https://api.deepseek.com', defaultModel: 'deepseek-v4-flash' },
  openai: { baseURL: 'https://api.openai.com/v1', defaultModel: 'gpt-4o-mini' },
}

export interface AIClientConfig { provider: string; apiKey: string; baseURL: string; model: string; source: 'admin' | 'env' }

/**
 * Provider / key / model for the AI features (auto-replies, AI test, reply
 * suggestions, support AI). The key saved in /admin/ai-settings wins, with the
 * admin's provider and optional `ai_model` setting; otherwise DEEPSEEK_API_KEY
 * (platform key: /admin/platform-keys, else the environment). Server-side only: the key never leaves the server.
 */
export async function getAIConfig(): Promise<AIClientConfig | null> {
  const { getSetting } = await import('./settings')
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
  const adminKey = str(await getSetting('ai_deepseek_api_key', ''))
  if (adminKey) {
    const provider = str(await getSetting('ai_provider', 'deepseek')) || 'deepseek'
    const p = AI_PROVIDERS[provider] || AI_PROVIDERS.deepseek
    const model = str(await getSetting('ai_model', '')) || p.defaultModel
    return { provider: AI_PROVIDERS[provider] ? provider : 'deepseek', apiKey: adminKey, baseURL: p.baseURL, model, source: 'admin' }
  }
  const { platformKey } = await import('./platform-keys')
  const envKey = str(await platformKey('DEEPSEEK_API_KEY'))
  if (!envKey) return null
  return { provider: 'deepseek', apiKey: envKey, baseURL: AI_PROVIDERS.deepseek.baseURL, model: str(process.env.DEEPSEEK_MODEL) || AI_PROVIDERS.deepseek.defaultModel, source: 'env' }
}

/** OpenAI-compatible client for getAIConfig(); throws when AI is not configured. */
export async function getAIClient(opts: { maxRetries?: number; timeoutMs?: number } = {}) {
  const cfg = await getAIConfig()
  if (!cfg) throw new Error('AI is not configured (no key in admin AI settings or DEEPSEEK_API_KEY)')
  const { default: OpenAI } = await import('openai')
  const timeout = Math.max(1000, Math.min(opts.timeoutMs ?? 20000, 60000))
  const client = new OpenAI({ apiKey: cfg.apiKey, baseURL: cfg.baseURL, timeout, maxRetries: opts.maxRetries ?? 1 })
  return { client, model: cfg.model, provider: cfg.provider }
}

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
    // Drop the stored copy of the current message (the latest user turn).
    for (let i = turns.length - 1; i >= 0; i--) {
      if (turns[i].role !== 'user') continue
      if (turns[i].content.trim() === current.trim().slice(0, 2000)) turns.splice(i, 1)
      break
    }
    return turns.slice(-10)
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

function isTimeoutError(e: unknown): boolean {
  const err = e as { name?: string; message?: string; constructor?: { name?: string } } | null
  const name = String(err?.name || err?.constructor?.name || '')
  return /timeout/i.test(name) || /timed? ?out/i.test(String(err?.message || ''))
}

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
  /** Settings already loaded by the caller. */
  settings?: Record<string, any> | null
  /**
   * The CRM AI sales agent step (lib/channels/bot-routing AiMode): 'default'
   * agent when configured else the plain reply (WhatsApp); 'only' agent, never
   * the plain reply; 'skip' plain reply only.
   */
  agentMode?: 'default' | 'only' | 'skip'
}): Promise<boolean> {
  const { userId, instanceId, instance, from, message, contactName, contactId } = params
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
  if (isMediaPlaceholder(message) || !message.trim()) {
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
      deadline: params.deadline, allowQueue, aiSettings: settings,
    })
    if (agent) {
      if (agent.queue) return await queueAIReply(params)
      if (agent.sent) await incrementAiUsage(userId, settings.id, settings.replies_this_month)
      return agent.sent
    }
    if (agentMode === 'only') { console.log(`[AI] SKIP: agent-only channel and no agent answered`); return false }
  }

  // 5. Escalation (comma or Arabic comma separated; normalised whole words)
  const escWords = splitList(settings.escalation_keywords || DEFAULT_ESCALATION_KEYWORDS)
  if (anyKeywordMatches(message, escWords)) {
    console.log(`[AI] escalation triggered`)
    if (contactId) await db.from('contacts').update({ ai_opted_out: true }).eq('id', contactId).eq('user_id', userId)
    await db.from('notifications').insert({ user_id: userId, type: 'warning', title: '👤 Customer requested human agent', body: `${contactName || from} wants a human`, link: '/dashboard/chat' })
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
      if (remaining < 1500) return false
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
    // Out of time inside the webhook: let the scheduler try once more.
    if (params.deadline && allowQueue && isTimeoutError(e)) return await queueAIReply(params)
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
