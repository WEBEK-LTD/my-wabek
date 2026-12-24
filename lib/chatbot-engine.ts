import { smartSend, smartSendWAWeb, SmartSendResult } from '@/lib/wa-smart-send'
import { supabaseAdmin } from './supabase'
import { saveConversationAssignment } from './inbox-access'
import { mayOpenConversation } from './team-recipients'
import { emitWebhookEvent } from './outgoing-webhooks'
import { z } from 'zod'
import { anyKeywordMatches, cleanKeywords, isMediaPlaceholder, normalizeText, toLatinDigits } from './bot-text'
import { botRepliesRateLimited, createPlanCheck, findContactId, isWAWebInstance, PlanCheck, sleepUntil } from './bot-guard'
import { botJobsAvailable, countBotRun, delayNodeMs, enqueueBotJob, inlineDelayMs } from './bot-jobs'
import { v4 as uuidv4 } from 'uuid'
import { channelTargetOf, messageScopeColumn } from './channels/bot-target'

// ─────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────

interface ChatbotNode {
  id: string
  type: 'start' | 'message' | 'question' | 'condition' | 'buttons' | 'delay' | 'tag' | 'assign' | 'end' | 'jump' | 'ai'
  data: Record<string, unknown>
}

interface ChatbotEdge {
  id: string
  source: string
  target: string
  label?: string
}

interface Session {
  id: string
  user_id: string
  flow_id: string
  contact_phone: string
  current_node_id: string
  variables: Record<string, unknown>
  is_active: boolean
}

// Engine bookkeeping kept in session.variables (works on every schema
// version of chatbot_sessions): the number the conversation runs on, the
// contact, when the session last moved, and a pending scheduled delay.
const V_INSTANCE = '_instance_id'
const V_CONTACT = '_contact_id'
const V_TOUCHED = '_touched_at'
const V_RESUME_AT = '_resume_at'
/** Channel conversations (Instagram / Messenger / Telegram / SMS / email): the conversation to answer. */
const V_CONVERSATION = '_conversation_id'

/** A session nobody answered for this long is over; the next message starts fresh. */
export const CHATBOT_SESSION_TTL_MS = 24 * 60 * 60 * 1000
/** A scheduled delay that has not run this long after its time runs inline. */
const STALE_RESUME_MS = 5 * 60 * 1000

/** Trigger types the engine and editor know. Legacy opt_in / button_reply behave like any_message. */
export const CHATBOT_TRIGGERS = ['keyword', 'any_message', 'first_message', 'opt_in', 'button_reply'] as const

// ── Shared validation for chatbot flows (POST + PUT) ─────────────────────────
export const chatbotFlowSchema = z.object({
  name: z.string().trim().min(1).max(200),
  description: z.string().max(2000).nullable().optional(),
  trigger_type: z.enum(CHATBOT_TRIGGERS),
  // Empty / blank keywords are rejected (they would never match anything).
  trigger_keywords: z.array(z.string().trim().min(1).max(200)).max(100),
  instance_id: z.string().uuid().nullable().optional(),
  nodes: z.array(z.record(z.unknown())).max(200),
  edges: z.array(z.record(z.unknown())).max(500),
  is_active: z.boolean(),
  priority: z.number().int().min(-1000).max(1000),
})

/**
 * Keywords to store for a flow: only a keyword flow keeps any (cleaned,
 * de-duplicated); other triggers store none, so stale keywords never
 * linger. A keyword flow needs at least one.
 */
export function keywordsForTrigger(triggerType: string, keywords: readonly string[] | null | undefined): { keywords: string[] } | { error: string } {
  if (triggerType !== 'keyword') return { keywords: [] }
  const clean = cleanKeywords(keywords || [])
  if (!clean.length) return { error: 'At least one keyword is required' }
  return { keywords: clean }
}

// ─────────────────────────────────────────────────────────
// Branch selection (pure; shared with the flow tester /api/chatbot/test)
// ─────────────────────────────────────────────────────────

type EdgeLike = { source: string; target: string; label?: string }
export type ChatbotButton = { id?: string; text: string }

/** First outgoing edge of a node (unlabelled flow). */
export function firstEdge<E extends EdgeLike>(edges: E[], nodeId: string): E | undefined {
  return edges.find(e => e.source === nodeId)
}

/** Result of a condition node against the session variables. */
export function evaluateCondition(data: Record<string, unknown>, variables: Record<string, unknown>): boolean {
  // Compared like keywords: case, Arabic letter variants, tashkeel and digits do not matter.
  const variable = normalizeText(toLatinDigits(String(variables[data.variable as string] ?? '')))
  const op = data.operator as string
  const val = normalizeText(toLatinDigits(String(data.value ?? '')))
  if (op === 'equals') return variable === val
  if (op === 'contains') return variable.includes(val)
  if (op === 'starts_with') return variable.startsWith(val)
  if (op === 'not_empty') return !!String(variables[data.variable as string] ?? '').trim()
  return false
}

/**
 * The unlabelled edge out of a branching step: "any other case" of older
 * flows. A labelled edge belongs to its own choice and is never a fallback.
 */
const otherEdge = <E extends EdgeLike>(edges: E[], nodeId: string): E | undefined =>
  edges.find(e => e.source === nodeId && !e.label)

/** Edge labelled 'true' / 'false' for the result, else the unlabelled one. None: the flow stops there. */
export function conditionEdge<E extends EdgeLike>(edges: E[], nodeId: string, result: boolean): E | undefined {
  return edges.find(e => e.source === nodeId && e.label === (result ? 'true' : 'false')) || otherEdge(edges, nodeId)
}

/**
 * The button the user picked: by id, text (normalised: case, Arabic letter
 * variants, tashkeel), or its 1-based number — also typed with
 * Arabic-Indic (١٢٣) or Persian (۱۲۳) digits.
 */
export function matchButton<B extends ChatbotButton>(buttons: B[], input: string): B | undefined {
  const raw = String(input || '').trim()
  const norm = normalizeText(raw)
  const digits = toLatinDigits(raw).replace(/[.)\-\s]+$/, '').trim()
  return buttons.find(b => b.id !== undefined && b.id === raw)
    || buttons.find(b => norm !== '' && normalizeText(String(b.text || '')) === norm)
    || buttons.find((_, i) => String(i + 1) === digits)
}

/** Edge labelled with the picked button's id, or with its text (flows saved before the editor used ids), else the unlabelled one. */
export function buttonEdge<E extends EdgeLike>(edges: E[], nodeId: string, matched: ChatbotButton | undefined): E | undefined {
  const own = matched && (
    edges.find(e => e.source === nodeId && !!e.label && matched.id !== undefined && e.label === matched.id)
    || edges.find(e => e.source === nodeId && !!e.label && e.label === matched.text)
    || edges.find(e => e.source === nodeId && !!e.label && normalizeText(e.label) === normalizeText(matched.text)))
  return own || otherEdge(edges, nodeId)
}

/** Session variable: the step whose buttons were already sent again after a reply that matched none. */
export const BUTTONS_REPEATED = '_repeated'

/**
 * What follows a reply to a buttons step: a branch; the end when the picked
 * button leads nowhere; the buttons again, once, when the reply matches none
 * of them, then the chat is left to the team.
 */
export function buttonsOutcome<E extends EdgeLike>(edges: E[], node: { id: string; data?: Record<string, unknown> }, reply: string, variables: Record<string, unknown>):
  { matched?: ChatbotButton; go: E } | { matched?: ChatbotButton; stop: 'picked' | 'unknown' } | { repeat: true } {
  const matched = matchButton((node.data?.buttons as ChatbotButton[]) || [], reply)
  const edge = buttonEdge(edges, node.id, matched)
  if (edge) return { matched, go: edge }
  if (matched) return { matched, stop: 'picked' }
  return variables[BUTTONS_REPEATED] === node.id ? { stop: 'unknown' } : { repeat: true }
}

/** Replace {{variable}} placeholders with session variables. */
export function renderFlowText(text: string, variables: Record<string, unknown>): string {
  let out = text
  for (const [key, val] of Object.entries(variables)) {
    if (key.startsWith('_')) continue
    const safeKey = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    out = out.replace(new RegExp(`\\{\\{${safeKey}\\}\\}`, 'gi'), String(val))
  }
  return out
}

/** Message text of a node as sent (buttons are listed as numbered options). */
export function nodeMessageText(node: { type: string; data: Record<string, unknown> }): string {
  let text = (node.data.text || node.data.message || node.data.question || '') as string
  if (node.type === 'buttons') {
    const buttons = (node.data.buttons as Array<{ text: string }>) || []
    if (buttons.length) text = `${text}\n\n${buttons.map((b, i) => `${i + 1}. ${b.text}`).join('\n')}`
  }
  return text
}

type FlowLike = { trigger_type?: string | null; trigger_keywords?: string[] | null }

/**
 * How a flow is triggered, by its trigger_type only (stale keywords on a
 * non-keyword flow are ignored): 'keyword' | 'first_message' | 'any_message'.
 * Legacy opt_in / button_reply / unknown types act as any_message.
 */
export function flowTriggerKind(flow: FlowLike): 'keyword' | 'first_message' | 'any_message' {
  const t = String(flow.trigger_type || '')
  if (t === 'keyword') return 'keyword'
  if (t === 'first_message') return 'first_message'
  return 'any_message'
}

/**
 * Whether a flow's trigger matches `message` (shared with the tester).
 * Keyword flows: whole-word, normalised match of a non-empty keyword.
 * any_message / first_message: any text message (first_message also needs
 * `isFirst`). A bare media placeholder ("[image]") is not something the
 * contact wrote: it triggers nothing.
 */
export function flowTriggerMatches(flow: FlowLike, message: string, isFirst = true): boolean {
  const kind = flowTriggerKind(flow)
  if (isMediaPlaceholder(message) || !String(message || '').trim()) return false
  if (kind === 'keyword') return anyKeywordMatches(message, flow.trigger_keywords || [])
  return kind === 'any_message' || isFirst
}

// ─────────────────────────────────────────────────────────
// Session helpers
// ─────────────────────────────────────────────────────────

type Emit = (...args: Parameters<typeof emitWebhookEvent>) => void

/** Fire-and-forget webhook (never awaited on the reply path, never throws). */
const fireWebhook: Emit = (...args) => { emitWebhookEvent(...args).catch(() => {}) }

interface RunEnv {
  instance: Record<string, unknown>
  contactId: string | null
  deadline?: number
  emit: Emit
}

function sessionTouchedAt(s: Record<string, unknown>): number {
  const vars = (s.variables && typeof s.variables === 'object' ? s.variables : {}) as Record<string, unknown>
  const candidates = [vars[V_TOUCHED], s.last_interaction_at, s.updated_at, s.started_at, s.created_at]
  for (const c of candidates) {
    const t = typeof c === 'string' ? Date.parse(c) : NaN
    if (Number.isFinite(t)) return t
  }
  return 0
}

/** Persist the current node + variables, stamping the activity time. */
async function saveSession(session: Session, patch: { current_node_id?: string; is_active?: boolean; variables?: Record<string, unknown> } = {}) {
  if (patch.variables) session.variables = patch.variables
  if (patch.current_node_id) session.current_node_id = patch.current_node_id
  session.variables = { ...session.variables, [V_TOUCHED]: new Date().toISOString() }
  const row: Record<string, unknown> = { variables: session.variables }
  if (patch.current_node_id) row.current_node_id = patch.current_node_id
  if (patch.is_active !== undefined) { row.is_active = patch.is_active; session.is_active = patch.is_active }
  await supabaseAdmin().from('chatbot_sessions').update(row).eq('id', session.id)
}

async function endSession(sessionId: string) {
  await supabaseAdmin().from('chatbot_sessions').update({ is_active: false }).eq('id', sessionId)
}

// ─────────────────────────────────────────────────────────
// Entry point
// ─────────────────────────────────────────────────────────

/**
 * Run chatbot flows for an inbound message. Returns true when the chatbot
 * handled the message (a reply was sent, or the conversation is waiting on
 * a scheduled step / was stopped by the loop guard) — the AI must not answer.
 */
export async function processChatbotMessage(params: {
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
  /** Collects outgoing-webhook deliveries (the caller awaits them alongside the replies). */
  emit?: Emit
}): Promise<boolean> {
  const { userId, instanceId, instance, from, message, contactName } = params
  const db = supabaseAdmin()
  const planCheck = params.planCheck || createPlanCheck()
  const emit = params.emit || fireWebhook

  try {
    // 1. Active session for this contact (one per contact per account)
    const { data: sessionRow } = await db
      .from('chatbot_sessions')
      .select('*, chatbot_flows(*)')
      .eq('user_id', userId)
      .eq('contact_phone', from)
      .eq('is_active', true)
      .maybeSingle()

    if (sessionRow) {
      const flow = (sessionRow as { chatbot_flows?: Record<string, unknown> | null }).chatbot_flows || null
      const vars = (sessionRow.variables && typeof sessionRow.variables === 'object' ? sessionRow.variables : {}) as Record<string, unknown>
      const sessionInstance = typeof vars[V_INSTANCE] === 'string' ? vars[V_INSTANCE] as string : null
      const expired = Date.now() - sessionTouchedAt(sessionRow) > CHATBOT_SESSION_TTL_MS
      const flowOff = !flow || flow.is_active !== true || (!!flow.instance_id && flow.instance_id !== instanceId)

      if (sessionInstance && sessionInstance !== instanceId) {
        // The conversation runs on another of the account's numbers: leave it
        // alone and treat this message as a new one on this number.
        console.log(`[CHATBOT] session belongs to another number — not continued`)
      } else if (expired || flowOff) {
        console.log(`[CHATBOT] session ended (${expired ? 'expired' : 'flow paused/removed'}) flow_id=${sessionRow.flow_id}`)
        await endSession(sessionRow.id)
      } else if (!(await planCheck(userId, 'allow_chatbot'))) {
        console.log(`[CHATBOT] plan has no chatbot — session ended user=${userId}`)
        await endSession(sessionRow.id)
        return false
      } else {
        console.log(`[CHATBOT] continuing session flow_id=${sessionRow.flow_id}`)
        const contactId = params.contactId || (vars[V_CONTACT] as string | undefined) || await findContactId(userId, from)
        if (await botRepliesRateLimited(userId, instanceId, contactId, 'chatbot', messageScopeColumn(instance))) return true
        const target = channelTargetOf(instance)
        const session: Session = { ...(sessionRow as Session), variables: { ...vars, [V_INSTANCE]: instanceId, [V_CONTACT]: contactId, ...(target ? { [V_CONVERSATION]: target.conversationId } : {}) } }
        return await continueFlow(session, flow!, message, { instance, contactId, deadline: params.deadline, emit })
      }
    }

    // 2. Active flows for this number (null instance_id = all numbers)
    const { data: flows } = await db
      .from('chatbot_flows')
      .select('*')
      .eq('user_id', userId)
      .eq('is_active', true)
      .order('created_at', { ascending: true })

    const eligible = (flows || []).filter(f => !f.instance_id || f.instance_id === instanceId)
    if (!eligible.length) return false

    // 3. Match by trigger type: keyword flows first (most specific), then a
    //    first_message flow (only on the contact's first message), then
    //    any_message (also legacy opt_in / button_reply).
    const byPriority = (a: Record<string, unknown>, b: Record<string, unknown>) =>
      (Number(b.priority) || 0) - (Number(a.priority) || 0)
    const sorted = [...eligible].sort(byPriority)
    let matched: Record<string, any> | null =
      sorted.find(f => flowTriggerKind(f) === 'keyword' && flowTriggerMatches(f, message)) || null

    if (!matched && !isMediaPlaceholder(message)) {
      const firstFlows = sorted.filter(f => flowTriggerKind(f) === 'first_message')
      if (firstFlows.length && await isFirstInboundMessage(userId, instanceId, from, params.contactId, messageScopeColumn(instance))) {
        matched = firstFlows.find(f => flowTriggerMatches(f, message, true)) || null
      }
    }
    if (!matched) matched = sorted.find(f => flowTriggerKind(f) === 'any_message' && flowTriggerMatches(f, message)) || null

    if (!matched) {
      console.log(`[CHATBOT] no flow matched`)
      return false
    }

    // Plan downgraded / expired: flows stay saved but stop running.
    if (!(await planCheck(userId, 'allow_chatbot'))) {
      console.log(`[CHATBOT] plan has no chatbot — flow "${matched.name}" not run user=${userId}`)
      return false
    }

    console.log(`[CHATBOT] matched flow="${matched.name}" trigger=${matched.trigger_type}`)

    // 4. Validate flow has nodes
    const nodes: ChatbotNode[] = matched.nodes || []
    const startNode = nodes.find(n => n.type === 'start') || nodes[0]
    if (!startNode) {
      console.log(`[CHATBOT] flow has no nodes — AI will handle`)
      return false
    }

    const contactId = params.contactId || await findContactId(userId, from)
    if (await botRepliesRateLimited(userId, instanceId, contactId, 'chatbot', messageScopeColumn(instance))) return true

    // 5. Create session
    const newSession: Session = {
      id: uuidv4(),
      user_id: userId,
      flow_id: matched.id,
      contact_phone: from,
      current_node_id: startNode.id,
      variables: {
        name: contactName || from, phone: from,
        [V_INSTANCE]: instanceId, [V_CONTACT]: contactId, [V_TOUCHED]: new Date().toISOString(),
        ...(channelTargetOf(instance) ? { [V_CONVERSATION]: channelTargetOf(instance)!.conversationId } : {}),
      },
      is_active: true,
    }
    await db.from('chatbot_sessions').upsert(newSession, { onConflict: 'user_id,contact_phone' })

    // Not awaited here: a slow webhook receiver must not delay the reply.
    emit(userId, 'chatbot_triggered', {
      flow_id: matched.id, flow_name: matched.name, trigger_type: matched.trigger_type || null,
      from, instance_id: instanceId, message,
    })

    // 6. Execute from start node
    const replied = await executeNode(startNode, newSession, matched, { instance, contactId, deadline: params.deadline, emit })

    await countBotRun('chatbot', matched.id)

    return replied
  } catch (err) {
    console.error('[CHATBOT] error:', err)
    return false
  }
}

// ─────────────────────────────────────────────────────────
// Continue existing session
// ─────────────────────────────────────────────────────────

async function continueFlow(
  session: Session,
  flow: Record<string, unknown>,
  userInput: string,
  env: RunEnv
): Promise<boolean> {
  const nodes: ChatbotNode[] = (flow.nodes as ChatbotNode[]) || []
  const edges: ChatbotEdge[] = (flow.edges as ChatbotEdge[]) || []

  const currentNode = nodes.find(n => n.id === session.current_node_id)
  if (!currentNode) {
    await endSession(session.id)
    return false
  }

  const goTo = async (edge: ChatbotEdge | undefined): Promise<boolean | null> => {
    const next = edge ? nodes.find(n => n.id === edge.target) : undefined
    if (!next) return null
    await saveSession(session, { current_node_id: next.id })
    return await executeNode(next, session, flow, env)
  }

  // Paused on a scheduled delay: the flow continues by itself. A message in
  // the meantime gets no other bot reply; if the scheduler is late by
  // minutes (cron not running), continue right now instead.
  if (currentNode.type === 'delay') {
    const resumeAt = Date.parse(String(session.variables[V_RESUME_AT] || ''))
    if (Number.isFinite(resumeAt) && Date.now() - resumeAt < STALE_RESUME_MS) return true
    const r = await goTo(firstEdge(edges, currentNode.id))
    if (r === null) { await endSession(session.id); return false }
    return r
  }

  // Handle question input
  if (currentNode.type === 'question') {
    const varName = (currentNode.data.variable as string) || 'answer'
    session.variables = { ...session.variables, [varName]: userInput }
    const r = await goTo(firstEdge(edges, currentNode.id))
    if (r !== null) return r
    // Last node: the answer is stored and the conversation is over.
    await saveSession(session, { is_active: false })
    return true
  }

  // Handle button selection
  if (currentNode.type === 'buttons') {
    const out = buttonsOutcome(edges, currentNode, userInput, session.variables)
    if ('repeat' in out) {
      await sendMsg(currentNode, session, env)
      await saveSession(session, { variables: { ...session.variables, [BUTTONS_REPEATED]: currentNode.id } })
      return true
    }
    if ('go' in out) {
      const { [BUTTONS_REPEATED]: _done, ...rest } = session.variables
      session.variables = rest
      const r = await goTo(out.go)
      if (r !== null) return r
    }
    // The picked button leads nowhere, or a second reply matched none: the flow is over.
    await saveSession(session, { is_active: false })
    return !('stop' in out && out.stop === 'unknown')
  }

  // Default: move to next node
  const r = await goTo(firstEdge(edges, currentNode.id))
  if (r !== null) return r

  // No further node to go to — the flow has ended. Deactivate this session
  // so the NEXT incoming message starts fresh via flow matching.
  await endSession(session.id)
  return false
}

// ─────────────────────────────────────────────────────────
// Execute a single node — returns true if a message was sent
// ─────────────────────────────────────────────────────────

// Guards against misconfigured / malicious flows: a single inbound message may
// execute at most MAX_STEPS_PER_RUN nodes, never the same node twice (no input
// is awaited inside a run, so a revisit is always a loop). Delays longer than
// a short pause are scheduled (bot_scheduled_jobs) instead of slept.
const MAX_STEPS_PER_RUN = 25

interface RunContext { steps: number; visited: Set<string>; inlineDelayLeftMs: number }
const newRun = (deadline?: number): RunContext => ({ steps: 0, visited: new Set<string>(), inlineDelayLeftMs: inlineDelayMs(deadline) })

async function executeNode(
  node: ChatbotNode,
  session: Session,
  flow: Record<string, unknown>,
  env: RunEnv,
  run: RunContext = newRun(env.deadline)
): Promise<boolean> {
  const db = supabaseAdmin()
  const edges: ChatbotEdge[] = (flow.edges as ChatbotEdge[]) || []
  const nodes: ChatbotNode[] = (flow.nodes as ChatbotNode[]) || []
  const instance = env.instance

  run.steps++
  if (run.steps > MAX_STEPS_PER_RUN || run.visited.has(node.id)) {
    console.warn(`[CHATBOT] run aborted flow=${String(flow.id)} node=${node.id} steps=${run.steps} (loop or step limit)`)
    await endSession(session.id)
    return false
  }
  run.visited.add(node.id)

  const goTo = async (target: ChatbotNode | undefined): Promise<boolean> => {
    if (!target) {
      // Nothing after this node: the conversation is over.
      await saveSession(session, { is_active: false })
      return false
    }
    await saveSession(session, { current_node_id: target.id })
    return await executeNode(target, session, flow, env, run)
  }
  const next = (): Promise<boolean> => {
    const edge = firstEdge(edges, node.id)
    return goTo(edge ? nodes.find(n => n.id === edge.target) : undefined)
  }

  switch (node.type) {
    case 'start': {
      const startEdge = firstEdge(edges, node.id)
      if (!startEdge) {
        // No connection drawn from Start. If there's exactly one other node,
        // assume it's meant to follow Start directly (common case: user adds
        // a single "message" node but never draws the connecting line).
        const others = nodes.filter(n => n.id !== node.id)
        if (others.length === 1) return await goTo(others[0])
        console.log(`[CHATBOT] start node has no outgoing edge and ${others.length} other nodes — nothing to execute`)
        await endSession(session.id)
        return false
      }
      return await next()
    }

    case 'message': {
      const sent = await sendMsg(node, session, env)
      const later = await next()
      return sent || later
    }

    case 'question':
    case 'buttons': {
      const sent = await sendMsg(node, session, env)
      await saveSession(session, { current_node_id: node.id })
      return sent || true
    }

    case 'delay': {
      const ms = delayNodeMs(node.data.seconds, 1)
      const edge = firstEdge(edges, node.id)
      const target = edge ? nodes.find(n => n.id === edge.target) : undefined
      if (!target) { await saveSession(session, { is_active: false }); return false }

      const budgetLeft = env.deadline ? env.deadline - Date.now() - 2000 : Infinity
      if (ms <= run.inlineDelayLeftMs && ms <= budgetLeft) {
        run.inlineDelayLeftMs -= ms
        await sleepUntil(ms, env.deadline)
        return await goTo(target)
      }
      if (botJobsAvailable()) {
        const resumeAt = new Date(Date.now() + ms)
        const jobId = await enqueueBotJob({
          // Channel conversations: no WhatsApp number (the session carries the conversation).
          userId: session.user_id, instanceId: channelTargetOf(instance) ? null : (instance.id as string) || null, kind: 'chatbot_resume',
          payload: { session_id: session.id, flow_id: session.flow_id, delay_node_id: node.id },
          runAt: resumeAt,
        })
        if (jobId) {
          // Wait on the delay node; the job moves the session on.
          session.variables = { ...session.variables, [V_RESUME_AT]: resumeAt.toISOString() }
          await saveSession(session, { current_node_id: node.id })
          return true
        }
      }
      // Scheduler unavailable (migration 042 not applied): capped inline pause.
      const fallback = Math.min(ms, 10_000, Math.max(0, budgetLeft))
      if (fallback > 0) await sleepUntil(fallback, env.deadline)
      return await goTo(target)
    }

    case 'condition': {
      const result = evaluateCondition(node.data, session.variables)
      const edge = conditionEdge(edges, node.id, result)
      return await goTo(edge ? nodes.find(n => n.id === edge.target) : undefined)
    }

    case 'tag': {
      const tags = (node.data.tags as string[]) || []
      if (tags.length) {
        const { data: contact } = await db.from('contacts')
          .select('tags').eq('phone', session.contact_phone).eq('user_id', session.user_id).maybeSingle()
        if (contact) {
          const existing = contact.tags || []
          const merged = existing.concat(tags).filter((v: string, i: number, a: string[]) => a.indexOf(v) === i)
          await db.from('contacts').update({ tags: merged })
            .eq('phone', session.contact_phone).eq('user_id', session.user_id)
        }
      }
      return await next()
    }

    case 'assign': {
      const assignedTo = node.data.assigned_to as string
      if (assignedTo) {
        const contactId = env.contactId || await findContactId(session.user_id, session.contact_phone)
        const target = channelTargetOf(instance)
        const instanceId = target ? null : (instance.id as string) || null
        // The owner, or a team member who can open this conversation; else it waits, open, for anyone.
        const patch = {
          ...(await mayOpenConversation(session.user_id, assignedTo, instanceId) ? { assigned_to: assignedTo } : {}),
          status: 'open', updated_at: new Date().toISOString(),
        }
        if (contactId) {
          const { error } = target
            ? await db.from('conversation_assignments').update(patch).eq('id', target.conversationId).eq('owner_id', session.user_id)
            : await saveConversationAssignment(db, { owner_id: session.user_id, contact_id: contactId, instance_id: instanceId, ...patch })
          if (error) console.error('[CHATBOT] assign failed:', error.message)
        }
      }
      return await next()
    }

    case 'end': {
      // Optional closing message (the editor's "رسالة ختامية").
      const sent = await sendMsg(node, session, env)
      await endSession(session.id)
      return sent // nothing sent → let AI take over if needed
    }

    default:
      return await next()
  }
}

// ─────────────────────────────────────────────────────────
// Scheduled continuation after a delay node (bot_scheduled_jobs)
// ─────────────────────────────────────────────────────────

export async function resumeChatbotSession(job: {
  userId: string
  instanceId: string | null
  payload: Record<string, unknown>
  planCheck?: PlanCheck
  deadline?: number
}): Promise<{ sent: boolean; skipped?: string }> {
  const db = supabaseAdmin()
  const sessionId = String(job.payload.session_id || '')
  const delayNodeId = String(job.payload.delay_node_id || '')
  if (!sessionId || !delayNodeId) return { sent: false, skipped: 'bad_payload' }

  const { data: row } = await db.from('chatbot_sessions').select('*, chatbot_flows(*)')
    .eq('id', sessionId).eq('user_id', job.userId).maybeSingle()
  if (!row || !row.is_active) return { sent: false, skipped: 'session_ended' }
  // The contact moved the conversation on (or a new flow replaced it).
  if (row.current_node_id !== delayNodeId || row.flow_id !== job.payload.flow_id) return { sent: false, skipped: 'session_moved' }

  const flow = (row as { chatbot_flows?: Record<string, unknown> | null }).chatbot_flows || null
  const vars = (row.variables && typeof row.variables === 'object' ? row.variables : {}) as Record<string, unknown>
  const instanceId = (typeof vars[V_INSTANCE] === 'string' ? vars[V_INSTANCE] as string : null) || job.instanceId
  if (!flow || flow.is_active !== true || (!!flow.instance_id && flow.instance_id !== instanceId)) {
    await endSession(sessionId)
    return { sent: false, skipped: 'flow_inactive' }
  }
  const planCheck = job.planCheck || createPlanCheck()
  if (!(await planCheck(job.userId, 'allow_chatbot'))) {
    await endSession(sessionId)
    return { sent: false, skipped: 'plan' }
  }
  if (!instanceId) return { sent: false, skipped: 'no_instance' }
  let instance: Record<string, unknown> | null = null
  if (typeof vars[V_CONVERSATION] === 'string') {
    // Channel conversation (lib/channels/bots.ts).
    const { channelBotTarget } = await import('./channels/bots')
    const { channelInstance } = await import('./channels/bot-target')
    const target = await channelBotTarget(job.userId, vars[V_CONVERSATION] as string)
    instance = target ? channelInstance(job.userId, target) : null
  } else {
    const { data } = await db.from('whatsapp_instances').select('*').eq('id', instanceId).eq('user_id', job.userId).maybeSingle()
    instance = data as Record<string, unknown> | null
  }
  if (!instance) return { sent: false, skipped: 'instance_gone' }

  const nodes: ChatbotNode[] = (flow.nodes as ChatbotNode[]) || []
  const edges: ChatbotEdge[] = (flow.edges as ChatbotEdge[]) || []
  const edge = firstEdge(edges, delayNodeId)
  const target = edge ? nodes.find(n => n.id === edge.target) : undefined
  const { [V_RESUME_AT]: _drop, ...rest } = vars
  const session: Session = { ...(row as Session), variables: rest }
  if (!target) { await saveSession(session, { is_active: false }); return { sent: false, skipped: 'end' } }

  const contactId = (vars[V_CONTACT] as string | undefined) || await findContactId(job.userId, row.contact_phone)
  await saveSession(session, { current_node_id: target.id })
  const sent = await executeNode(target, session, flow, { instance, contactId, deadline: job.deadline, emit: fireWebhook })
  return { sent }
}

// ─────────────────────────────────────────────────────────
// Send a message — returns true if sent successfully
// ─────────────────────────────────────────────────────────

async function sendMsg(node: ChatbotNode, session: Session, env: RunEnv): Promise<boolean> {
  // Buttons are listed as numbered options; {{variables}} are filled in.
  const raw = nodeMessageText(node)
  if (!raw.trim()) return false
  const text = renderFlowText(raw, session.variables)
  const instance = env.instance
  const contactId = env.contactId || null

  try {
    const target = channelTargetOf(instance)
    if (target) {
      const { sendBotTextOnChannel } = await import('./channels/bots')
      const r = await sendBotTextOnChannel({ ownerId: session.user_id, target, text, source: 'chatbot', extraMeta: { flow_id: session.flow_id } })
      return r.ok
    }
    if (isWAWebInstance(instance)) {
      // Guarded send (plan limit / opt-out); smartSendWAWeb persists the row.
      const r = await smartSendWAWeb({
        userId: session.user_id, instanceId: instance.id as string, to: session.contact_phone, text,
        contactId, source: 'chatbot', extraMeta: { flow_id: session.flow_id },
      })
      if (r.error && !r.messageId) return false
    } else {
      // smartSend inserts the outbound `messages` row itself (wa_message_id
      // dedup + meta.source='chatbot') — never insert a second one here.
      const r: SmartSendResult = await smartSend({
        userId: session.user_id, instanceId: instance.id as string,
        phoneNumberId: instance.phone_number_id as string, accessToken: instance.access_token as string,
        to: session.contact_phone, text, contactId, source: 'chatbot', flowId: session.flow_id,
      })
      if (r.error && !r.messageId) return false
    }
    return true
  } catch (err) {
    console.error('[CHATBOT] send error:', err)
    return false
  }
}

/**
 * True when the contact has at most one inbound message on this instance
 * (the message being processed, already stored by the webhook).
 */
async function isFirstInboundMessage(userId: string, instanceId: string, phone: string, contactId?: string | null, scope: 'instance_id' | 'channel_account_id' = 'instance_id'): Promise<boolean> {
  try {
    const db = supabaseAdmin()
    let ids: string[] = contactId ? [contactId] : []
    if (!ids.length) {
      const digits = String(phone || '').replace(/[^0-9]/g, '')
      const { data: rows } = await db.from('contacts').select('id').eq('user_id', userId)
        .in('phone', Array.from(new Set([phone, digits, `+${digits}`].filter(Boolean)))).limit(5)
      ids = (rows || []).map(r => r.id)
    }
    if (!ids.length) return true
    const { count, error } = await db.from('messages').select('id', { count: 'exact', head: true })
      .eq('user_id', userId).eq(scope, instanceId).eq('direction', 'inbound').in('contact_id', ids)
    if (error || count === null) return false
    return count <= 1
  } catch {
    return false
  }
}
