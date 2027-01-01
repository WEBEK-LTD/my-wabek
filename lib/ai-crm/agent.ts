// AI sales agent on WhatsApp (roadmap #84) — server only.
//
// Plugs into the EXISTING AI step of the bot orchestrator: processAIReply
// (lib/ai-engine.ts) calls runAgentTurn() when the number has an enabled
// agent config, and then never runs the plain AI reply — one AI per message.
//
// One turn:
//   1. config, plan (allow_ai_agent), account off switch, working hours
//   2. free hand-off checks: explicit request, VIP, angry, injection, daily cap
//   3. context: history (+ voice-note transcripts), knowledge base, catalog,
//      services + real free slots, qualification fields, deal stages, tone
//   4. one model call → JSON decision → every guardrail (core.parseAgentDecision)
//   5. hand-off, human review (review / actions_review), or send + execute
//   6. every step is written to ai_agent_actions (transparency log)
import { randomUUID } from 'crypto'
import { supabaseAdmin } from '@/lib/supabase'
import { getUserPlanOrThrow } from '@/lib/middleware'
import { isMissingDbObject } from '@/lib/db-compat'
import { anyKeywordMatches, isMediaPlaceholder } from '@/lib/bot-text'
import { escalationWords } from '@/lib/ai-engine'
import { insertCodedNotification } from '@/lib/notification-codes'
import { sendMobilePush } from '@/lib/mobile-push'
import { mayOpenConversation, NO_NUMBER } from '@/lib/team-recipients'
import { accountTz } from '@/lib/reports/server'
import { dayStartInTz } from '@/lib/tz-dates'
import { dateKeyIn, localTimeIn } from '@/lib/appointments/core'
import { kbForMessage, finishKbAnswer } from '@/lib/crm-support/kb'
import { rankArticles, tokenize } from '@/lib/crm-support/kb-search'
import {
  agentActiveNow, currentMood, guessLanguage, isVipContact, needsReview, parseAgentDecision, preHandoff, selectToneExamples, toneBlock,
  type AgentAction, type AgentDecision, type HandoffReason, type HoursMode, type ReviewMode,
} from './core'
import { buildAgentPrompt, serviceDay, type PromptField, type PromptProduct, type PromptService, type PromptStage } from './agent-prompt'
import { looksLikeInjection, type Turn } from './safety'
import { aiComplete, aiConfigured } from './provider'
import { isTimeoutError } from '@/lib/ai-client'
import { accessFromPlan, addTokens, consumeQuota, featureOn, loadSettings, releaseQuota, type DB } from './server'
import { executeAction, type ExecCtx } from './agent-tools'
import { sendAiText } from './send'
import { customerText } from './texts'
import { customerLanguage } from './translate'
import { channelTargetOf, CHANNEL_AGENT_ACTIONS, messageScopeColumn } from '@/lib/channels/bot-target'
import { activeGoal, clearGoal, cleanGoal, setGoal } from './goals'
import { setAiPause } from './pause'
import { resumeAi, staffHold, staffWaitMinutes, threadOf, withoutCurrent } from './staff'
import { channelInstance, type ChannelBotTarget } from '@/lib/channels/bot-target'
import { isPlaceholderPhone, waAddress, type Channel } from '@/lib/channels/types'
import { inInbox } from '@/lib/governance/scope'

export interface AgentConfig {
  id: string; user_id: string; instance_id: string; enabled: boolean; review_mode: ReviewMode
  business_brief: string | null; allowed_topics: string[]; blocked_topics: string[]; max_discount_pct: number
  confidence_threshold: number; hours_mode: HoursMode; working_hours: Record<string, unknown>; timezone: string
  qualify_enabled: boolean; qualify_fields: Partial<Record<'budget' | 'need' | 'timeline', string>>
  can_book: boolean; can_send_products: boolean; can_send_quotes: boolean; can_payment_links: boolean; can_manage_deals: boolean
  pipeline_id: string | null; handoff_vip: boolean; handoff_negative: boolean; handoff_low_confidence: boolean
  handoff_assign_to: string | null; max_turns_per_day: number
}

export async function loadAgentConfig(db: DB, userId: string, instanceId: string): Promise<AgentConfig | null> {
  const { data, error } = await db.from('ai_agent_configs').select('*').eq('user_id', userId).eq('instance_id', instanceId).maybeSingle()
  if (error) { if (!isMissingDbObject(error)) console.error('[ai-agent] config:', error.message); return null }
  if (!data) return null
  const c = data as AgentConfig
  return { ...c, max_discount_pct: Number(c.max_discount_pct) || 0, confidence_threshold: Number(c.confidence_threshold) || 0.65 }
}

export interface AgentTurnResult { handled: boolean; sent: boolean; queue?: boolean }

interface LogRow {
  user_id: string; instance_id: string; contact_id: string | null; run_id: string; kind: string; status: string
  payload?: unknown; result?: unknown; reason?: string | null; confidence?: number | null
  inbound_excerpt?: string | null; reply_text?: string | null; error?: string | null
  /**
   * A turn on another channel: its conversation, added to the payload of every row. Review approvals
   * answer there, and members limited to some numbers do not see the turn (instance_id only names the
   * number whose agent answered).
   */
  via?: { channel: string; channel_account_id: string; channel_conversation_id: string }
}
async function log(db: DB, rows: LogRow[]): Promise<void> {
  if (!rows.length) return
  const { error } = await db.from('ai_agent_actions').insert(rows.map(({ via, ...r }) => ({ result: {}, ...r, payload: typeof r.payload === 'string' ? r.payload : { ...(r.payload || {}), ...via } })))
  if (error) console.error('[ai-agent] log failed:', error.message)
}

/** The daily reply limit counts from midnight in the account's time zone. */
const startOfDay = async (db: DB, userId: string) => dayStartInTz(new Date(), await accountTz(db, userId)).toISOString()

const AGENT_MIN_MS = 6000

export async function runAgentTurn(p: {
  userId: string; instanceId: string; instance: Record<string, unknown>; from: string; message: string
  contactId: string | null; contactName?: string; deadline?: number; allowQueue: boolean
  aiSettings: Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
  /** Somebody of the team answered since the turn began. */
  staffCameFirst?: () => Promise<boolean>
}): Promise<AgentTurnResult | null> {
  const db = supabaseAdmin()
  // Channel conversation (lib/channels/bots.ts): the agent configured on the chosen WhatsApp number.
  const target = channelTargetOf(p.instance)
  const cfgInstanceId = target ? target.configInstanceId : p.instanceId
  if (!cfgInstanceId) return null
  const cfg = await loadAgentConfig(db, p.userId, cfgInstanceId)
  if (!cfg?.enabled) return null

  let plan: Record<string, unknown> | null
  try { plan = await getUserPlanOrThrow(p.userId) } catch { return { handled: true, sent: false } }
  const access = accessFromPlan(plan)
  const settings = await loadSettings(db, p.userId)
  // Plan without the agent → the plain AI reply keeps working as before.
  if (!access.features.agent || !settings.enabled) return null
  if (!p.contactId || !p.message.trim() || isMediaPlaceholder(p.message)) return { handled: true, sent: false }
  if (!agentActiveNow(cfg.hours_mode, cfg.working_hours, cfg.timezone)) return { handled: true, sent: false }
  if (!(await aiConfigured())) return { handled: true, sent: false }

  const runId = randomUUID()
  const excerpt = p.message.slice(0, 500)
  const base = {
    user_id: p.userId, instance_id: cfgInstanceId, contact_id: p.contactId, run_id: runId, inbound_excerpt: excerpt,
    ...(target ? { via: { channel: target.channel, channel_account_id: target.accountId, channel_conversation_id: target.conversationId } } : {}),
  }
  const today = await startOfDay(db, p.userId)

  const [{ data: contact }, insightRes, turnsRes] = await Promise.all([
    db.from('contacts').select('id, name, phone, email, variables, lifecycle_stage, tags').eq('id', p.contactId).eq('user_id', p.userId).maybeSingle(),
    cfg.handoff_negative
      ? db.from('ai_conversation_insights').select('sentiment, analyzed_at').eq('user_id', p.userId).eq('contact_id', p.contactId).maybeSingle()
      : { data: null },
    db.from('ai_agent_actions').select('id', { count: 'exact', head: true }).eq('user_id', p.userId).eq('contact_id', p.contactId).eq('kind', 'reply').gte('created_at', today),
  ])
  const { data: person } = insightRes.data ? await db.from('messages').select('created_at').eq('user_id', p.userId).eq('contact_id', p.contactId)
    .eq('direction', 'outbound').eq('meta->>source', 'live_chat').order('created_at', { ascending: false }).limit(1) : { data: null }
  const mood = currentMood(insightRes.data as { sentiment: string | null; analyzed_at: string | null } | null, (person?.[0] as { created_at: string } | undefined)?.created_at || null)
  const c = (contact || {}) as { name?: string | null; email?: string | null; variables?: Record<string, string> | null; lifecycle_stage?: string | null; tags?: unknown }

  // 2. Free hand-off checks
  const pre = preHandoff({
    explicitRequest: anyKeywordMatches(p.message, escalationWords(p.aiSettings)),
    isVip: isVipContact(c), sentiment: mood,
    handoffVip: cfg.handoff_vip, handoffNegative: cfg.handoff_negative, injection: looksLikeInjection(p.message),
    turnsToday: turnsRes.count || 0, maxTurnsPerDay: cfg.max_turns_per_day,
  })
  if (pre) {
    if (pre === 'daily_cap') {
      // The team was told once today: silent until tomorrow.
      const { count } = await db.from('ai_agent_actions').select('id', { count: 'exact', head: true })
        .eq('user_id', p.userId).eq('contact_id', p.contactId).eq('kind', 'handoff').eq('reason', pre).gte('created_at', today)
      if (count) return { handled: true, sent: false }
    }
    await handoff(db, cfg, p, base, pre, '', null)
    return { handled: true, sent: false }
  }

  // Time budget inside the webhook: hand the turn to the scheduler when tight.
  let timeoutMs = 25000
  if (p.deadline) {
    const remaining = p.deadline - Date.now() - 1500
    if (remaining < AGENT_MIN_MS) {
      if (p.allowQueue) return { handled: false, sent: false, queue: true }
      throw new Error('No time left for the AI agent') // the job runner tries again
    }
    timeoutMs = Math.min(timeoutMs, remaining)
  }

  // 3. Context
  const ctxData = await buildContext(db, p, cfg, plan, c, access, settings)
  if (target) {
    // Product cards, quotes, payment links and bookings message the customer on WhatsApp: CRM-only actions here.
    for (const k of Object.keys(ctxData.capabilities) as (keyof typeof ctxData.capabilities)[]) if (k !== 'can_manage_deals') ctxData.capabilities[k] = false
  }
  // A journey handed this customer to the agent with an instruction (startAgentForContact).
  const goal = await activeGoal(db, p.userId, p.contactId)
  const prompt = buildAgentPrompt({
    company: String(p.aiSettings.company_name || ''), brief: withGoal(cfg.business_brief, goal), language: guessLanguage(p.message),
    maxDiscountPct: cfg.max_discount_pct, allowedTopics: cfg.allowed_topics || [], blockedTopics: cfg.blocked_topics || [],
    capabilities: ctxData.capabilities, qualify: cfg.qualify_enabled, kbContext: ctxData.kb?.context || '',
    products: ctxData.products, services: ctxData.services, fields: ctxData.fields, stages: ctxData.stages,
    hasOpenDeal: ctxData.hasOpenDeal, customerName: c.name || p.contactName || null, timezone: ctxData.tz,
    now: ctxData.now, tone: ctxData.tone, history: ctxData.history, message: p.message,
    handoffUpset: cfg.handoff_negative, handoffUnsure: cfg.handoff_low_confidence,
  })

  let decision: AgentDecision
  try {
    const out = await aiComplete({ system: prompt.system, user: prompt.user, json: true, maxTokens: 700, temperature: 0.3, timeoutMs })
    await addTokens(p.userId, 'agent', out)
    decision = parseAgentDecision(out.text, {
      capabilities: ctxData.capabilities, maxDiscountPct: cfg.max_discount_pct, confidenceThreshold: cfg.confidence_threshold,
      handoffLowConfidence: cfg.handoff_low_confidence, allowedTopics: cfg.allowed_topics || [], blockedTopics: cfg.blocked_topics || [],
      products: new Map(ctxData.products.map(x => [x.id, x])), slots: ctxData.slots,
      fieldKeys: new Set(ctxData.fields.map(f => f.key)), stageIds: new Set(ctxData.stages.map(s => s.id)), hasOpenDeal: ctxData.hasOpenDeal,
      groundingText: ctxData.grounding, prices: ctxData.prices,
    })
  } catch (e) {
    const msg = (e as Error)?.message || 'ai_error'
    const outOfTime = !!p.deadline && isTimeoutError(e)
    if (outOfTime && p.allowQueue) return { handled: false, sent: false, queue: true }
    await log(db, [{ ...base, kind: 'blocked', status: 'failed', error: msg.slice(0, 200) }])
    if (outOfTime) throw e // the job runner tries again
    return { handled: true, sent: false }
  }

  if (target) decision.actions = decision.actions.filter(a => (CHANNEL_AGENT_ACTIONS as readonly string[]).includes(a.type))
  if (decision.rejected.length) {
    await log(db, decision.rejected.map(r => ({ ...base, kind: 'blocked', status: 'skipped', payload: r.action, reason: r.reason, confidence: decision.confidence })))
  }

  if (await p.staffCameFirst?.()) return { handled: true, sent: false }

  // 5a. Hand-off
  if (decision.handoff) {
    await handoff(db, cfg, p, base, decision.handoff, decision.handoffNote, decision)
    return { handled: true, sent: false }
  }

  const reply = finishKbAnswer(decision.reply, ctxData.kb)
  const meta = { topic: decision.topic, intent: decision.intent, language: decision.language, flags: decision.flags, ...(goal ? { journey_goal: true } : {}) }

  // 5b. Human review: nothing is sent until approved in the dashboard.
  if (needsReview(cfg.review_mode, decision.actions)) {
    await log(db, [
      { ...base, kind: 'reply', status: 'pending_review', reply_text: reply, payload: meta, confidence: decision.confidence },
      ...decision.actions.map(a => ({ ...base, kind: a.type, status: 'pending_review', payload: a, confidence: decision.confidence })),
    ])
    await insertCodedNotification({
      userId: p.userId, type: 'info', code: 'ai_review_pending', params: { name: c.name || p.contactName || (target ? 'Customer' : `+${p.from}`) },
      title: 'AI reply waiting for review', body: `${c.name || p.contactName || (target ? 'Customer' : p.from)}: ${excerpt.slice(0, 120)}`, link: '/dashboard/ai-agent?tab=review',
    })
    // Mobile app: owner + members who may review (ai_agent) and use this number.
    await sendMobilePush(p.userId, 'ai_review_pending', { name: c.name || p.contactName || `+${p.from}`, preview: excerpt.slice(0, 120) }, p.contactId ? { contact_id: p.contactId } : {}, { instanceId: p.instanceId, about: p.contactId ? inInbox(p.userId, p.contactId, { instance_id: p.instanceId, channel_account_id: target?.accountId }) : undefined })
    return { handled: true, sent: false }
  }

  // 5c. Send + execute
  const sent = await sendAiText({ userId: p.userId, instance: p.instance, to: p.from, text: reply, contactId: p.contactId })
  await log(db, [{ ...base, kind: 'reply', status: sent.ok ? 'done' : 'failed', reply_text: reply, payload: meta, result: { message_id: sent.messageId }, confidence: decision.confidence, error: sent.error || null }])
  if (sent.ok) {
    await runActions(db, decision.actions, base, {
      ownerId: p.userId, instanceId: cfgInstanceId, contactId: p.contactId, phone: p.from, name: c.name || p.contactName || null,
      lang: decision.language || guessLanguage(p.message), pipelineId: cfg.pipeline_id, actorId: null,
    }, access.limits.agent, decision.confidence)
  }
  return { handled: true, sent: sent.ok }
}

/** Executes validated actions one by one (each consumes one unit of the agent action quota) and logs them. */
export async function runActions(db: DB, actions: AgentAction[], base: Omit<LogRow, 'kind' | 'status'>, ctx: ExecCtx, limit: number, confidence: number | null): Promise<void> {
  for (const a of actions) {
    if (!(await consumeQuota(ctx.ownerId, 'agent', limit))) {
      await log(db, [{ ...base, kind: a.type, status: 'skipped', payload: a, reason: 'quota_exceeded', confidence }])
      continue
    }
    const r = await executeAction(ctx, a)
    await log(db, [{ ...base, kind: a.type, status: r.ok ? 'done' : 'failed', payload: a, result: r.result, error: r.error || null, confidence }])
  }
}

async function handoff(
  db: DB, cfg: AgentConfig, p: { userId: string; instance: Record<string, unknown>; from: string; contactId: string | null; contactName?: string; message: string },
  base: Omit<LogRow, 'kind' | 'status'>, reason: HandoffReason, note: string, decision: AgentDecision | null,
): Promise<void> {
  if (!p.contactId) return
  // Pause the AI for this customer (same switch as on the contact page) and raise the conversation.
  // The daily limit pauses nothing: it ends by itself tomorrow.
  if (reason !== 'daily_cap') {
    await setAiPause(db, p.userId, p.contactId, reason).catch(e => console.error('[ai-agent] pause failed:', (e as Error)?.message))
    await clearGoal(db, p.userId, p.contactId) // a journey's goal ends with the hand-off
  }
  const patch: Record<string, unknown> = { priority: reason === 'angry' ? 'urgent' : 'high', status: 'open', updated_at: new Date().toISOString() }
  const target = channelTargetOf(p.instance)
  const { data: conv } = target
    ? await db.from('conversation_assignments').select('id, assigned_to').eq('owner_id', p.userId).eq('id', target.conversationId).maybeSingle()
    : await db.from('conversation_assignments').select('id, assigned_to').eq('owner_id', p.userId).eq('contact_id', p.contactId).eq('instance_id', cfg.instance_id).maybeSingle()
  if (conv) {
    if (cfg.handoff_assign_to && !(conv as { assigned_to?: string | null }).assigned_to
      && await mayOpenConversation(p.userId, cfg.handoff_assign_to, target ? null : cfg.instance_id)) patch.assigned_to = cfg.handoff_assign_to
    await db.from('conversation_assignments').update(patch).eq('id', (conv as { id: string }).id)
  }
  // The customer asked for a person: tell them someone is coming.
  let ack: string | null = null
  if (reason === 'explicit_request') {
    ack = customerText('handoff', guessLanguage(p.message) || await customerLanguage(db, p.userId, p.contactId).catch(() => null))
    await sendAiText({ userId: p.userId, instance: p.instance, to: p.from, text: ack, contactId: p.contactId })
  }
  await log(db, [{ ...base, kind: 'handoff', status: 'done', reason, payload: { note, draft: decision?.reply || null, flags: decision?.flags || [], conversation_id: (conv as { id: string } | null)?.id || null }, confidence: decision?.confidence ?? null, reply_text: ack }])
  const who = p.contactName || (target ? 'Customer' : `+${p.from}`)
  await insertCodedNotification({
    userId: p.userId, type: 'warning', code: 'ai_handoff', params: { name: who, reason },
    title: '👤 AI agent handed a conversation to your team', body: `${who}: ${p.message.slice(0, 120)}`,
    link: target ? `/dashboard/chat?conversation=${target.conversationId}` : `/dashboard/chat?contact=${p.contactId}`,
  })
  // Mobile app: opens the conversation (owner + inbox members of this number).
  await sendMobilePush(p.userId, 'ai_handoff', { name: who, preview: p.message.slice(0, 120) },
    { contact_id: p.contactId, ...(conv ? { conversation_id: (conv as { id: string }).id } : {}) }, { instanceId: target ? NO_NUMBER : cfg.instance_id, about: inInbox(p.userId, p.contactId, { instance_id: cfg.instance_id, channel_account_id: target?.accountId }) })
}

// ── Context ───────────────────────────────────────────────────────────────────

async function buildContext(
  db: DB, p: { userId: string; instanceId: string; instance?: unknown; contactId: string | null; message: string },
  cfg: AgentConfig, plan: Record<string, unknown> | null, c: { variables?: Record<string, string> | null },
  access: ReturnType<typeof accessFromPlan>, settings: Awaited<ReturnType<typeof loadSettings>>,
) {
  const has = (k: string) => !plan || plan[k] === true
  const capabilities = {
    can_book: cfg.can_book && has('allow_appointments'),
    can_send_products: cfg.can_send_products && has('allow_commerce'),
    can_send_quotes: cfg.can_send_quotes && has('allow_quotes') && has('allow_commerce'),
    can_payment_links: cfg.can_payment_links && has('allow_commerce'),
    can_manage_deals: cfg.can_manage_deals && has('allow_crm'),
  }
  const contactId = p.contactId as string

  const [history, kb, products, services, fields, deal, tone] = await Promise.all([
    loadHistory(db, p.userId, contactId, p.instanceId, p.message, messageScopeColumn((p as { instance?: unknown }).instance)),
    kbForMessage(p.userId, p.message).catch(() => null),
    capabilities.can_send_products || capabilities.can_send_quotes || capabilities.can_payment_links ? loadProducts(db, p.userId, p.message) : Promise.resolve([] as PromptProduct[]),
    capabilities.can_book ? loadServices(db, p.userId, p.message) : accountTz(db, p.userId).then(tz => ({ ...NO_SERVICES, tz })),
    loadFields(db, p.userId, cfg, c.variables || {}),
    capabilities.can_manage_deals ? loadDeal(p.userId, contactId, cfg.pipeline_id) : Promise.resolve({ stages: [] as PromptStage[], hasOpenDeal: false }),
    featureOn(access, settings, 'tone') ? loadTone(db, p.userId, p.message) : Promise.resolve(''),
  ])
  const grounding = [
    kb?.context || '',
    ...products.map(x => `${x.name} ${x.price} ${x.currency} ${x.description || ''}`),
    ...services.services.map(s => `${s.name} ${s.price} ${s.currency} ${s.duration_min}`),
    cfg.business_brief || '',
    `${cfg.max_discount_pct}`,
    ...fields.map(f => f.value || ''),
    ...history.map(h => h.text),
    p.message,
  ].join('\n')
  const at = Date.now()
  const now = `${new Date(at).toLocaleDateString('en-US', { weekday: 'long', timeZone: services.tz })} ${localTimeIn(at, services.tz)}`
  return { capabilities, history, kb, products, services: services.services, slots: services.slots, tz: services.tz, now, fields, stages: deal.stages, hasOpenDeal: deal.hasOpenDeal, tone, grounding, prices: [...products, ...services.services].map(x => x.price) }
}

async function loadHistory(db: DB, userId: string, contactId: string, instanceId: string, current: string, scope: 'instance_id' | 'channel_account_id' = 'instance_id'): Promise<Turn[]> {
  const { data } = await db.from('messages').select('id, direction, content, type, meta, created_at')
    .eq('user_id', userId).eq('contact_id', contactId).eq(scope, instanceId).order('created_at', { ascending: false }).limit(16)
  const rows = ((data || []) as { id: string; direction: string; content: string | null; type: string; meta: Record<string, unknown> | null }[]).reverse()
  // Voice notes: use their transcript when there is one.
  const audioIds = rows.filter(r => r.type === 'audio' || r.type === 'ptt').map(r => r.id)
  const transcripts = new Map<string, string>()
  if (audioIds.length) {
    const { data: ann } = await db.from('ai_message_annotations').select('message_id, transcript').in('message_id', audioIds)
    for (const a of (ann || []) as { message_id: string; transcript: string | null }[]) if (a.transcript) transcripts.set(a.message_id, a.transcript)
  }
  const turns: Turn[] = []
  for (const r of rows) {
    const text = transcripts.has(r.id) ? `[voice note] ${transcripts.get(r.id)}` : String(r.content || '')
    if (!text.trim() || isMediaPlaceholder(text)) continue
    turns.push({ from: r.direction === 'inbound' ? 'customer' : r.meta?.source === 'ai_assistant' ? 'ai' : 'business', text })
  }
  // The message being answered is passed separately.
  return withoutCurrent(turns, current, t => (t.from === 'customer' ? t.text : null)).slice(-12)
}

async function loadProducts(db: DB, userId: string, message: string): Promise<PromptProduct[]> {
  // The words of the message are looked up in the whole catalog; without a match the newest products are shown.
  // A word loses its last letter, so "shirts" also finds "shirt" (the ranking below decides).
  const words = Array.from(new Set(tokenize(message).map(w => (w.length > 4 ? w.slice(0, -1) : w)))).slice(0, 24)
  const found = words.length ? await db.rpc('ai_search_products', { p_user: userId, p_words: words, p_limit: 60 }) : null
  if (found?.error) console.error('[ai-agent] product search:', found.error.message)
  let data = found?.data as unknown[] | null | undefined
  if (!data?.length) {
    const r = await db.from('commerce_products').select('id, name, description, category, price, currency, track_inventory, stock_qty')
      .eq('user_id', userId).eq('is_active', true).order('updated_at', { ascending: false }).limit(300)
    if (r.error) console.error('[ai-agent] products:', r.error.message)
    data = r.data
  }
  if (!data?.length) return []
  const rows = data as { id: string; name: string; description: string | null; category: string | null; price: number; currency: string; track_inventory: boolean; stock_qty: number }[]
  const hits = rankArticles(rows.map(r => ({ id: r.id, title: r.name, body: `${r.category || ''} ${r.description || ''}` })), message, { limit: 8, minScore: 0 })
  const chosen = hits.length ? hits.map(h => rows.find(r => r.id === h.doc.id)!) : rows.slice(0, 5)
  return chosen.filter(Boolean).map(r => ({
    id: r.id, name: r.name, price: Number(r.price), currency: r.currency,
    in_stock: !r.track_inventory || Number(r.stock_qty) > 0, description: r.description ? r.description.slice(0, 200) : null,
  }))
}

interface Services { services: PromptService[]; slots: Map<string, string>; tz: string }
const NO_SERVICES = { services: [] as PromptService[], slots: new Map<string, string>() }

async function loadServices(db: DB, userId: string, message: string): Promise<Services> {
  try {
    const appt = await import('@/lib/appointments/server')
    const settings = await appt.loadSettings(db, userId)
    const [list, staff] = await Promise.all([appt.loadServices(db, userId, { activeOnly: true, publicOnly: true }), appt.loadStaff(db, userId, { activeOnly: true })])
    if (!list.length) return { ...NO_SERVICES, tz: settings.timezone }
    const ranked = rankArticles(list.map(s => ({ id: s.id, title: s.name, body: s.description || '' })), message, { limit: 3, minScore: 0 })
    const chosen = (ranked.length ? ranked.map(h => list.find(s => s.id === h.doc.id)!) : list.slice(0, 3)).filter(Boolean)
    const from = dateKeyIn(Date.now(), settings.timezone)
    const out: PromptService[] = []
    const slots = new Map<string, string>()
    for (const s of chosen) {
      const days = await appt.availableSlots(db, userId, settings, { service: s, staff, fromDate: from, days: 7 })
      // The model sees and answers with local times only; the start of the slot is looked up here.
      const local = days.map(d => ({ date: d.date, times: d.slots.map(x => {
        const at = localTimeIn(Date.parse(x.start), settings.timezone)
        if (!slots.has(`${s.id}|${at}`)) slots.set(`${s.id}|${at}`, x.start)
        return at.slice(11)
      }) }))
      out.push({ id: s.id, name: s.name, duration_min: s.duration_min, price: Number(s.price), currency: settings.currency, days: local.map(d => serviceDay(d.date, d.times, message)) })
    }
    return { services: out, slots, tz: settings.timezone }
  } catch (e) {
    console.error('[ai-agent] services:', (e as Error)?.message)
    return { ...NO_SERVICES, tz: await accountTz(db, userId).catch(() => 'UTC') }
  }
}

const ROLE_LABEL: Record<string, string> = { budget: 'budget', need: 'need', timeline: 'timeline' }

async function loadFields(db: DB, userId: string, cfg: AgentConfig, values: Record<string, string>): Promise<PromptField[]> {
  if (!cfg.qualify_enabled) return []
  const map = cfg.qualify_fields || {}
  const keys = Object.values(map).filter((k): k is string => typeof k === 'string' && /^[A-Za-z0-9_.-]{1,64}$/.test(k))
  if (!keys.length) return []
  const { data } = await db.from('crm_field_definitions').select('key, label, type, options').eq('user_id', userId).in('key', keys)
  const defs = new Map(((data || []) as { key: string; label: string; type: string; options: unknown }[]).map(d => [d.key, d]))
  return (Object.entries(map) as [keyof typeof ROLE_LABEL, string][]).filter(([, k]) => defs.has(k)).map(([role, k]) => ({
    key: k, label: defs.get(k)!.label || ROLE_LABEL[role] || k, type: defs.get(k)!.type, options: Array.isArray(defs.get(k)!.options) ? (defs.get(k)!.options as unknown[]).map(String) : [], role: (role in ROLE_LABEL ? role : 'other') as PromptField['role'], value: values[k] ? String(values[k]) : null,
  }))
}

async function loadDeal(ownerId: string, contactId: string, pipelineId: string | null): Promise<{ stages: PromptStage[]; hasOpenDeal: boolean }> {
  try {
    const { dealsForContact, listPipelines } = await import('@/lib/crm/deals')
    const open = (await dealsForContact(ownerId, contactId)).find(d => d.status === 'open') || null
    const pipelines = await listPipelines(ownerId)
    const pipe = pipelines.find(x => x.id === (open?.pipeline_id || pipelineId)) || pipelines[0]
    const stages = (pipe?.stages || []).map(s => ({ id: s.id, name: s.name, current: s.id === open?.stage_id }))
    return { stages: open ? stages : [], hasOpenDeal: !!open }
  } catch {
    return { stages: [], hasOpenDeal: false }
  }
}

async function loadTone(db: DB, userId: string, message: string): Promise<string> {
  const [{ data: prof }, { data: ex }] = await Promise.all([
    db.from('ai_tone_profiles').select('status, summary, traits').eq('user_id', userId).maybeSingle(),
    db.from('ai_tone_examples').select('id, text, context').eq('user_id', userId).limit(200),
  ])
  const pr = prof as { status: string; summary: string | null; traits: Record<string, string> } | null
  if (!pr || pr.status !== 'ready' || !pr.summary) return ''
  return toneBlock({ summary: pr.summary, traits: pr.traits || {} }, selectToneExamples(message, (ex || []) as { id: string; text: string; context: string | null }[], 3))
}

/** Tone block for other AI writers (inbox suggestions). Empty when off / not built. */
export async function toneForAccount(userId: string, message: string): Promise<string> {
  try {
    const db = supabaseAdmin()
    const plan = await getUserPlanOrThrow(userId)
    const access = accessFromPlan(plan)
    const settings = await loadSettings(db, userId)
    return featureOn(access, settings, 'tone') ? await loadTone(db, userId, message) : ''
  } catch { return '' }
}

/** Owner's brief + the instruction of the journey that handed the customer over. */
export function withGoal(brief: string | null, goal: string | null): string | null {
  if (!goal) return brief
  return [brief || '', `CURRENT GOAL FOR THIS CUSTOMER (set by an automated journey; follow it within all rules above):\n${goal.slice(0, 1000)}`].filter(Boolean).join('\n\n')
}

// ── Journey hand-over ─────────────────────────────────────────────────────────

export type StartAgentResult =
  | { ok: true; sent: boolean; pendingReview: boolean; channel: Channel; runId: string; messageId: string | null }
  | { ok: false; reason: 'plan' | 'ai_off' | 'not_configured' | 'no_contact' | 'opted_out' | 'ai_opted_out' | 'no_conversation'
      | 'outside_hours' | 'daily_cap' | 'quota' | 'handoff' | 'send_failed' | 'error'; error?: string }

/**
 * Hands a customer to the AI sales agent with an instruction (journey step
 * "Hand over → AI", lib/journeys/wire.ts). The agent writes the first message
 * towards `goal` and keeps the goal in its brief for the customer's next
 * messages (ai_agent_goals, 7 days). Every agent rule applies:
 *   plan allow_ai_agent + the account's AI switch, the AI reply allowance
 *   (ai_settings) and the agent action quota, the contact's AI opt-out and
 *   marketing opt-out, working hours, the daily turn cap, review mode (the
 *   message waits for approval), guardrails (a reply the checks reject is not
 *   sent — the journey then falls back to a person).
 * WhatsApp: the number of the customer's latest WhatsApp conversation that has
 * an enabled agent, else the account's first one (24 h window: the AI_FOLLOWUP
 * template path of sendAiText). Other channels: the customer's latest thread
 * on that channel when the account turned the AI agent on there (Meta: only
 * inside the 24 h window).
 */
export async function startAgentForContact(p: {
  ownerId: string; contactId: string; goal: string; channel?: Channel
  journeyId?: string | null; enrolmentId?: string | null
}): Promise<StartAgentResult> {
  const channel: Channel = p.channel || 'whatsapp'
  const goal = cleanGoal(p.goal)
  try {
    const db = supabaseAdmin()
    let plan: Record<string, unknown> | null
    try { plan = await getUserPlanOrThrow(p.ownerId) } catch { return { ok: false, reason: 'error', error: 'plan_unavailable' } }
    const access = accessFromPlan(plan)
    const settings = await loadSettings(db, p.ownerId)
    if (!access.features.agent) return { ok: false, reason: 'plan' }
    if (!settings.enabled) return { ok: false, reason: 'ai_off' }

    const { data: contactRow } = await db.from('contacts').select('id, name, phone, email, variables, lifecycle_stage, tags, ai_opted_out, opted_out, is_blocked')
      .eq('id', p.contactId).eq('user_id', p.ownerId).maybeSingle()
    const c = contactRow as { id: string; name: string | null; phone: string; email: string | null; variables: Record<string, string> | null; lifecycle_stage: string | null; tags: unknown; ai_opted_out: boolean | null; opted_out: boolean | null; is_blocked: boolean | null } | null
    if (!c) return { ok: false, reason: 'no_contact' }
    if (c.opted_out || c.is_blocked) return { ok: false, reason: 'opted_out' }
    if (c.ai_opted_out) return { ok: false, reason: 'ai_opted_out' }

    // Where the conversation happens.
    let instance: Record<string, unknown> | null = null
    let instanceId: string | null = null // the virtual id for channels, the number otherwise
    let cfgInstanceId: string | null = null
    let target: ChannelBotTarget | null = null
    if (channel === 'whatsapp') {
      if (isPlaceholderPhone(c.phone)) return { ok: false, reason: 'no_conversation' }
      const { data: cfgs } = await db.from('ai_agent_configs').select('instance_id').eq('user_id', p.ownerId).eq('enabled', true)
      const enabled = new Set(((cfgs || []) as { instance_id: string }[]).map(r => r.instance_id))
      if (!enabled.size) return { ok: false, reason: 'not_configured' }
      const { data: convs } = await db.from('conversation_assignments').select('instance_id').eq('owner_id', p.ownerId).eq('contact_id', c.id)
        .not('instance_id', 'is', null).order('last_message_at', { ascending: false, nullsFirst: false }).limit(10)
      cfgInstanceId = ((convs || []) as { instance_id: string }[]).map(r => r.instance_id).find(id => enabled.has(id)) || Array.from(enabled)[0]
      const { loadInstance } = await import('./send')
      instance = await loadInstance(p.ownerId, cfgInstanceId)
      if (!instance) return { ok: false, reason: 'not_configured' }
      instanceId = cfgInstanceId
    } else {
      const { data: convs } = await db.from('conversation_assignments').select('id').eq('owner_id', p.ownerId).eq('contact_id', c.id).eq('channel', channel)
        .not('channel_account_id', 'is', null).order('last_message_at', { ascending: false, nullsFirst: false }).limit(1)
      const convId = (convs?.[0] as { id: string } | undefined)?.id
      if (!convId) return { ok: false, reason: 'no_conversation' }
      const { channelBotTarget } = await import('@/lib/channels/bots')
      const { data: accRow } = await db.from('conversation_assignments').select('channel_account_id').eq('id', convId).maybeSingle()
      const { data: acc } = await db.from('channel_accounts').select('bot_settings').eq('id', (accRow as { channel_account_id: string } | null)?.channel_account_id || '').eq('user_id', p.ownerId).maybeSingle()
      const { normalizeBotSettings } = await import('@/lib/channels/bot-routing')
      if (!normalizeBotSettings((acc as { bot_settings?: unknown } | null)?.bot_settings).ai_agent) return { ok: false, reason: 'not_configured' }
      target = await channelBotTarget(p.ownerId, convId)
      if (!target?.configInstanceId) return { ok: false, reason: 'not_configured' }
      cfgInstanceId = target.configInstanceId
      instance = channelInstance(p.ownerId, target)
      instanceId = target.accountId
    }

    const cfg = await loadAgentConfig(db, p.ownerId, cfgInstanceId)
    if (!cfg?.enabled) return { ok: false, reason: 'not_configured' }
    if (!agentActiveNow(cfg.hours_mode, cfg.working_hours, cfg.timezone)) return { ok: false, reason: 'outside_hours' }
    const { checkAILimit, incrementAiUsage, loadInstanceAISettings } = await import('@/lib/ai-engine')
    const aiSettings = await loadInstanceAISettings(p.ownerId, cfgInstanceId)
    if (!aiSettings?.is_enabled) return { ok: false, reason: 'ai_off' }
    if (!(await aiConfigured())) return { ok: false, reason: 'ai_off' }
    if (!(await checkAILimit(p.ownerId)).allowed) return { ok: false, reason: 'quota' }
    // A person is writing with this customer: the journey goes to the team.
    const thread = threadOf(p.ownerId, c.id, instanceId as string, instance)
    const held = await staffHold(db, thread)
    const wait = staffWaitMinutes(aiSettings)
    if (held && (!wait || Date.now() - Date.parse(held) < wait * 60_000)) return { ok: false, reason: 'ai_opted_out' }
    const startedAt = new Date()
    const { count: turnsToday } = await db.from('ai_agent_actions').select('id', { count: 'exact', head: true })
      .eq('user_id', p.ownerId).eq('contact_id', c.id).eq('kind', 'reply').gte('created_at', await startOfDay(db, p.ownerId))
    if ((turnsToday || 0) >= cfg.max_turns_per_day) return { ok: false, reason: 'daily_cap' }
    if (!(await consumeQuota(p.ownerId, 'agent', access.limits.agent))) return { ok: false, reason: 'quota' }

    // The goal is kept for the customer's next messages (agent turns read it).
    if (goal) await setGoal(db, { ownerId: p.ownerId, contactId: c.id, goal, channel, instanceId: cfgInstanceId, conversationId: target?.conversationId || null, journeyId: p.journeyId, enrolmentId: p.enrolmentId })

    const runId = randomUUID()
    const excerpt = goal ? `[journey] ${goal.slice(0, 480)}` : '[journey]'
    const base = {
      user_id: p.ownerId, instance_id: cfgInstanceId, contact_id: c.id, run_id: runId, inbound_excerpt: excerpt,
      ...(target ? { via: { channel: target.channel, channel_account_id: target.accountId, channel_conversation_id: target.conversationId } } : {}),
    }
    const turn = { userId: p.ownerId, instanceId: instanceId as string, instance, contactId: c.id, message: goal || 'follow up' }
    const ctxData = await buildContext(db, turn, cfg, plan, c, access, settings)
    // An opening message proposes no actions.
    for (const k of Object.keys(ctxData.capabilities) as (keyof typeof ctxData.capabilities)[]) ctxData.capabilities[k] = false
    const prompt = buildAgentPrompt({
      company: String(aiSettings.company_name || ''), brief: withGoal(cfg.business_brief, goal || null), language: null,
      maxDiscountPct: cfg.max_discount_pct, allowedTopics: cfg.allowed_topics || [], blockedTopics: cfg.blocked_topics || [],
      capabilities: ctxData.capabilities, qualify: false, kbContext: ctxData.kb?.context || '',
      products: ctxData.products, services: ctxData.services, fields: ctxData.fields, stages: [],
      hasOpenDeal: ctxData.hasOpenDeal, customerName: c.name || null, timezone: ctxData.tz,
      now: ctxData.now, tone: ctxData.tone, history: ctxData.history, message: '', opening: true,
      handoffUpset: cfg.handoff_negative, handoffUnsure: cfg.handoff_low_confidence,
    })
    let decision: AgentDecision
    try {
      const out = await aiComplete({ system: prompt.system, user: prompt.user, json: true, maxTokens: 500, temperature: 0.4, timeoutMs: 25000 })
      await addTokens(p.ownerId, 'agent', out)
      decision = parseAgentDecision(out.text, {
        capabilities: ctxData.capabilities, maxDiscountPct: cfg.max_discount_pct, confidenceThreshold: cfg.confidence_threshold,
        handoffLowConfidence: cfg.handoff_low_confidence, allowedTopics: cfg.allowed_topics || [], blockedTopics: cfg.blocked_topics || [],
        products: new Map(), slots: new Map(), fieldKeys: new Set(), stageIds: new Set(), hasOpenDeal: ctxData.hasOpenDeal,
        groundingText: ctxData.grounding, prices: ctxData.prices,
      })
    } catch (e) {
      const msg = (e as Error)?.message || 'ai_error'
      await releaseQuota(p.ownerId, 'agent')
      await log(db, [{ ...base, kind: 'blocked', status: 'failed', error: msg.slice(0, 200), payload: { journey: true } }])
      return { ok: false, reason: 'error', error: msg.slice(0, 200) }
    }
    const meta = { topic: decision.topic, intent: decision.intent, language: decision.language, flags: decision.flags, journey: true, journey_id: p.journeyId || null }
    if (decision.handoff) {
      // The checks rejected the opening: nothing is sent, a person takes over (the journey assigns the conversation).
      await log(db, [{ ...base, kind: 'blocked', status: 'skipped', reason: decision.handoff, payload: { ...meta, draft: decision.reply || null }, confidence: decision.confidence }])
      await clearGoal(db, p.ownerId, c.id)
      return { ok: false, reason: 'handoff' }
    }
    const reply = finishKbAnswer(decision.reply, ctxData.kb)
    const ch: Channel = target ? target.channel : 'whatsapp'
    if (needsReview(cfg.review_mode, [])) {
      await log(db, [{ ...base, kind: 'reply', status: 'pending_review', reply_text: reply, payload: meta, confidence: decision.confidence }])
      await insertCodedNotification({
        userId: p.ownerId, type: 'info', code: 'ai_review_pending', params: { name: c.name || 'Customer' },
        title: 'AI reply waiting for review', body: `${c.name || 'Customer'}: ${excerpt.slice(0, 120)}`, link: '/dashboard/ai-agent?tab=review',
      })
      return { ok: true, sent: false, pendingReview: true, channel: ch, runId, messageId: null }
    }
    const sent = await sendAiText({ userId: p.ownerId, instance, to: waAddress(c.phone), text: reply, contactId: c.id })
    await log(db, [{ ...base, kind: 'reply', status: sent.ok ? 'done' : 'failed', reply_text: reply, payload: meta, result: { message_id: sent.messageId }, confidence: decision.confidence, error: sent.error || null }])
    if (!sent.ok) return { ok: false, reason: 'send_failed', error: sent.error }
    if (held) await resumeAi(db, thread, startedAt) // the agent also answers what the customer writes back
    await incrementAiUsage(p.ownerId, aiSettings.id, aiSettings.replies_this_month)
    return { ok: true, sent: true, pendingReview: false, channel: ch, runId, messageId: sent.messageId }
  } catch (e) {
    console.error('[ai-agent] journey hand-over failed:', (e as Error)?.message)
    return { ok: false, reason: 'error', error: (e as Error)?.message }
  }
}
