import { z } from 'zod'
import { smartSend, smartSendWAWeb } from '@/lib/wa-smart-send'
import { supabaseAdmin } from './supabase'
import { personalize } from './campaign-templates'
import { anyKeywordMatches, cleanKeywords, isMediaPlaceholder, splitList } from './bot-text'
import { botRepliesRateLimited, createPlanCheck, isWAWebInstance, PlanCheck, sleepUntil } from './bot-guard'
import { BOT_MAX_DELAY_SECONDS, botJobsAvailable, countBotRun, delayNodeMs, enqueueBotJob, inlineDelayMs } from './bot-jobs'

// ── Shared validation for automation flows (POST + PUT) ──────────────────────
export const automationNodeSchema = z.object({
  id: z.string().max(100),
  type: z.enum(['send_message', 'delay', 'condition', 'tag_contact', 'end']),
  data: z.record(z.string().max(4096)),
  next: z.string().optional(),
  nextFalse: z.string().optional(),
})

export const AUTOMATION_TRIGGERS = ['keyword', 'message_received', 'opt_in', 'scheduled'] as const

export const automationFlowSchema = z.object({
  name: z.string().trim().min(1).max(200),
  instance_id: z.string().uuid().nullable().optional(),
  trigger_type: z.enum(AUTOMATION_TRIGGERS),
  trigger_value: z.string().max(2000).nullable().optional(),
  nodes: z.array(automationNodeSchema).max(50).default([]),
  is_active: z.boolean().default(false),
})

/**
 * Normalise trigger_value for storage: a keyword flow keeps its cleaned,
 * comma-separated keywords (empty entries dropped, Arabic comma accepted);
 * any other trigger stores none, so stale keywords never linger.
 * Returns `undefined` when neither field is being changed.
 */
export function normalizeAutomationTrigger(
  triggerType: string | undefined,
  triggerValue: string | null | undefined,
): { trigger_value: string | null } | { error: string } | undefined {
  if (triggerType === undefined && triggerValue === undefined) return undefined
  // 'scheduled' (not selectable in the editor, never run by the engine) keeps its value untouched.
  if (triggerType === 'scheduled') return triggerValue === undefined ? undefined : { trigger_value: triggerValue }
  if (triggerType !== undefined && triggerType !== 'keyword') return { trigger_value: null }
  const keywords = cleanKeywords(splitList(triggerValue))
  if (triggerType === 'keyword' && !keywords.length) return { error: 'At least one keyword is required' }
  return { trigger_value: keywords.length ? keywords.join(', ') : null }
}

const AUTOMATION_MAX_REPLIES_PER_RUN = 5

type AutomationNode = { id?: string; type: string; data: Record<string, string>; next?: string }

export interface AutomationResult {
  /** A message was sent, or the rest of a matched flow (with a send) is scheduled. */
  replied: boolean
  /** Some flow matched and ran. */
  matched: boolean
}

interface RunCtx {
  db: ReturnType<typeof supabaseAdmin>
  userId: string
  instance: Record<string, any>
  from: string
  message: string
  contactRow: { id: string; tags?: string[] | null; name?: string | null; variables?: unknown } | null
  deadline?: number
  inlineDelayLeftMs: number
  repliesThisRun: number
}

function fillFor(ctx: RunCtx) {
  const vars = {
    name: (ctx.contactRow?.name as string | null) || null,
    phone: ctx.from,
    variables: (ctx.contactRow?.variables && typeof ctx.contactRow.variables === 'object' ? ctx.contactRow.variables : null) as Record<string, unknown> | null,
  }
  return (t: string) => personalize(t, vars).trim()
}

/**
 * Run a flow's nodes from `startIndex`. Returns whether a message was sent,
 * and whether the rest was handed to the scheduler (a long "delay" node).
 */
async function runNodes(ctx: RunCtx, flow: Record<string, any>, startIndex: number): Promise<{ sent: boolean; scheduled: boolean }> {
  const { db, userId, instance, from } = ctx
  const fill = fillFor(ctx)
  const nodes: AutomationNode[] = Array.isArray(flow.nodes) ? flow.nodes.slice(0, 50) : []
  let sent = false

  for (let i = startIndex; i < nodes.length; i++) {
    const node = nodes[i]
    if (!node || typeof node !== 'object') continue
    if (node.type === 'end') break

    if (node.type === 'send_message' && node.data?.text) {
      if (ctx.repliesThisRun >= AUTOMATION_MAX_REPLIES_PER_RUN) break
      const text = fill(node.data.text)
      if (!text) continue
      try {
        if (isWAWebInstance(instance)) {
          // Guarded send (plan limit / opt-out); persists the outbound row.
          const r = await smartSendWAWeb({
            userId, instanceId: instance.id, to: from, text, contactId: ctx.contactRow?.id || null,
            source: 'automation', extraMeta: { flow_id: flow.id },
          })
          if (r.blocked) break
          if (r.messageId || !r.error) { sent = true; ctx.repliesThisRun++ }
        } else {
          // smartSend persists the outbound message itself (with
          // meta.source='automation') — do not insert a second row.
          const r = await smartSend({
            userId, instanceId: instance.id, phoneNumberId: instance.phone_number_id, accessToken: instance.access_token,
            to: from, text, contactId: ctx.contactRow?.id || null, source: 'automation', flowId: flow.id,
          })
          if (r.blocked) break
          if (r.messageId) { sent = true; ctx.repliesThisRun++ }
        }
      } catch (e) { console.error('Automation send error:', (e as Error)?.message) }
      continue
    }

    if (node.type === 'delay') {
      const ms = delayNodeMs(node.data?.seconds, 0)
      if (ms <= 0) continue
      const rest = nodes.slice(i + 1)
      if (!rest.length) break
      // Short pauses run inline while the request's budget allows; longer
      // ones (or no budget left) continue from the next node via the cron.
      const budgetLeft = ctx.deadline ? ctx.deadline - Date.now() - 2000 : Infinity
      if (ms <= ctx.inlineDelayLeftMs && ms <= budgetLeft) {
        ctx.inlineDelayLeftMs -= ms
        await sleepUntil(ms, ctx.deadline)
        continue
      }
      if (botJobsAvailable()) {
        const jobId = await enqueueBotJob({
          userId, instanceId: instance.id, kind: 'automation_resume',
          payload: { flow_id: flow.id, node_index: i + 1, from, message: ctx.message, contact_id: ctx.contactRow?.id || null },
          runAt: new Date(Date.now() + ms),
        })
        if (jobId) {
          const willSend = rest.some(n => n?.type === 'send_message' && n.data?.text)
          return { sent, scheduled: willSend }
        }
      }
      // Scheduler unavailable (migration 042 not applied): the previous
      // behaviour — a capped inline pause.
      const fallback = Math.min(ms, 10_000, Math.max(0, budgetLeft))
      if (fallback > 0) await sleepUntil(fallback, ctx.deadline)
      continue
    }

    if (node.type === 'tag_contact' && node.data?.tag && ctx.contactRow) {
      const tags: string[] = ctx.contactRow.tags || []
      if (!tags.includes(node.data.tag)) {
        ctx.contactRow.tags = [...tags, node.data.tag]
        await db.from('contacts').update({ tags: ctx.contactRow.tags }).eq('id', ctx.contactRow.id).eq('user_id', userId)
      }
    }
  }
  return { sent, scheduled: false }
}

async function loadContact(db: ReturnType<typeof supabaseAdmin>, userId: string, from: string, contactId?: string | null) {
  if (contactId) {
    const { data } = await db.from('contacts').select('id, tags, name, variables').eq('id', contactId).eq('user_id', userId).maybeSingle()
    if (data) return data
  }
  const { data } = await db.from('contacts').select('id, tags, name, variables').eq('user_id', userId).eq('phone', from).maybeSingle()
  return data || null
}

/** Whether a flow's trigger matches this inbound event. */
export function automationTriggerMatches(
  flow: { trigger_type?: string | null; trigger_value?: string | null },
  trigger: 'message' | 'opt_in',
  message: string,
): boolean {
  const type = String(flow.trigger_type || '')
  if (trigger === 'opt_in') return type === 'opt_in'
  // A photo or voice message arrives as "[image]", "[audio]": not something the contact wrote.
  if (isMediaPlaceholder(message) || !message.trim()) return false
  if (type === 'message_received') return true
  if (type === 'keyword') return anyKeywordMatches(message, splitList(flow.trigger_value))
  return false // opt_in / scheduled never run on an inbound message
}

export async function executeAutomationFlow(params: {
  userId: string
  instanceId: string
  from: string
  message: string
  flowId?: string
  /** 'message' (default): an inbound message. 'opt_in': the contact (re)subscribed. */
  trigger?: 'message' | 'opt_in'
  contactId?: string | null
  /** Time budget of the calling request (ms epoch). */
  deadline?: number
  planCheck?: PlanCheck
  /** Already-loaded instance row (saves a query). */
  instance?: Record<string, any>
}): Promise<AutomationResult> {
  const none: AutomationResult = { replied: false, matched: false }
  try {
    const db = supabaseAdmin()
    const { userId, instanceId, from, message } = params
    const trigger = params.trigger || 'message'

    // Instance must belong to this user
    let instance = params.instance && params.instance.id === instanceId && params.instance.user_id === userId ? params.instance : null
    if (!instance) {
      const { data } = await db.from('whatsapp_instances').select('*')
        .eq('id', instanceId).eq('user_id', userId).maybeSingle()
      instance = data
    }
    if (!instance) return none

    // Find matching flows
    let q = db.from('automation_flows').select('*')
      .eq('user_id', userId).eq('is_active', true)
      .or(`instance_id.eq.${instanceId},instance_id.is.null`)
    if (params.flowId) q = q.eq('id', params.flowId)
    const { data: flows } = await q.order('created_at', { ascending: true })
    if (!flows?.length) return none

    const matching = flows.filter(f => automationTriggerMatches(f, trigger, message))
    if (!matching.length) return none

    // Plan downgraded / expired: active flows stop running (they stay saved).
    const planCheck = params.planCheck || createPlanCheck()
    if (!(await planCheck(userId, 'allow_automation'))) {
      console.log(`[automation] plan has no automation — ${matching.length} matching flow(s) skipped user=${userId}`)
      return none
    }

    const contactRow = await loadContact(db, userId, from, params.contactId)
    if (await botRepliesRateLimited(userId, instanceId, contactRow?.id || null, 'automation')) return none

    const ctx: RunCtx = {
      db, userId, instance, from, message, contactRow,
      deadline: params.deadline, inlineDelayLeftMs: inlineDelayMs(params.deadline), repliesThisRun: 0,
    }
    let replied = false
    for (const flow of matching) {
      const r = await runNodes(ctx, flow, 0)
      if (r.sent || r.scheduled) replied = true
      await countBotRun('automation', flow.id)
    }
    return { replied, matched: true }
  } catch (e) {
    console.error('[automation] error:', (e as Error)?.message)
    return none
  }
}

/** Scheduled continuation of a flow after a "delay" node (bot_scheduled_jobs). */
export async function resumeAutomationFlow(job: {
  userId: string
  instanceId: string
  payload: Record<string, unknown>
  planCheck?: PlanCheck
  deadline?: number
}): Promise<{ sent: boolean; skipped?: string }> {
  const db = supabaseAdmin()
  const flowId = String(job.payload.flow_id || '')
  const from = String(job.payload.from || '')
  const nodeIndex = Math.max(0, Math.floor(Number(job.payload.node_index) || 0))
  if (!flowId || !from) return { sent: false, skipped: 'bad_payload' }

  const { data: instance } = await db.from('whatsapp_instances').select('*')
    .eq('id', job.instanceId).eq('user_id', job.userId).maybeSingle()
  if (!instance) return { sent: false, skipped: 'instance_gone' }
  const { data: flow } = await db.from('automation_flows').select('*')
    .eq('id', flowId).eq('user_id', job.userId).maybeSingle()
  if (!flow || !flow.is_active) return { sent: false, skipped: 'flow_inactive' }
  if (flow.instance_id && flow.instance_id !== job.instanceId) return { sent: false, skipped: 'flow_moved' }

  const planCheck = job.planCheck || createPlanCheck()
  if (!(await planCheck(job.userId, 'allow_automation'))) return { sent: false, skipped: 'plan' }

  const contactRow = await loadContact(db, job.userId, from, (job.payload.contact_id as string | null) || null)
  const ctx: RunCtx = {
    db, userId: job.userId, instance, from, message: String(job.payload.message || ''), contactRow,
    deadline: job.deadline, inlineDelayLeftMs: inlineDelayMs(job.deadline), repliesThisRun: 0,
  }
  const r = await runNodes(ctx, flow, nodeIndex)
  return { sent: r.sent }
}

/**
 * Run `opt_in` automation flows for a contact that subscribed / re-subscribed
 * (START keyword, or the API/plugins recording opted_out:false). Without an
 * instance id the account's default connected number is used. Never throws.
 */
export async function fireOptInAutomations(params: { userId: string; phone: string; instanceId?: string | null }): Promise<void> {
  try {
    const db = supabaseAdmin()
    let instanceId = params.instanceId || null
    if (!instanceId) {
      const { data: rows } = await db.from('whatsapp_instances').select('id, is_default, status')
        .eq('user_id', params.userId).eq('status', 'connected').order('created_at', { ascending: true }).limit(20)
      instanceId = (rows?.find(r => r.is_default) || rows?.[0])?.id || null
    }
    if (!instanceId) return
    const { count } = await db.from('automation_flows').select('id', { count: 'exact', head: true })
      .eq('user_id', params.userId).eq('is_active', true).eq('trigger_type', 'opt_in')
    if (!count) return
    await executeAutomationFlow({ userId: params.userId, instanceId, from: params.phone, message: '', trigger: 'opt_in' })
  } catch (e) {
    console.error('[automation] opt_in trigger failed:', (e as Error)?.message)
  }
}

export { BOT_MAX_DELAY_SECONDS }
