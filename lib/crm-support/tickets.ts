// Support tickets engine (#71): create / update / comment, SLA due dates,
// automatic escalation on breach, optional WhatsApp status messages to the
// customer, and the CSAT survey when a ticket is resolved.
import { supabaseAdmin } from '../supabase'
import { getUserPlanOrThrow } from '../middleware'
import { insertCodedNotification } from '../notification-codes'
import {
  DEFAULT_SLA, DONE_STATUSES, TICKET_PRIORITIES, breachKind, computeDueDates, isPriority, isStatus, reassessSla,
  type SlaTarget, type TicketPriority, type TicketStatus,
} from './sla'
import { businessName, getHelpdeskSettings, isAccountPerson, planAllows, type HelpdeskSettings } from './server'
import { sendCrmText } from './messaging'
import { customerLang, customerText } from './customer-text'
import { maybeSendSurvey } from './surveys'
import { FULL_ACCESS, hiddenLink, type RecordAccess } from '../governance/scope'
import { canUseWhatsApp } from '../channels/phone-display'

type DB = ReturnType<typeof supabaseAdmin>

export interface TicketRow {
  id: string
  user_id: string
  number: number
  subject: string
  description: string | null
  status: TicketStatus
  priority: TicketPriority
  category_id: string | null
  contact_id: string | null
  conversation_id: string | null
  instance_id: string | null
  assignee_id: string | null
  source: string
  tags: string[]
  notify_customer: boolean
  first_response_at: string | null
  first_response_due_at: string | null
  resolution_due_at: string | null
  resolved_at: string | null
  closed_at: string | null
  escalated_at: string | null
  escalation_level: number
  sla_breached: boolean
  created_by: string | null
  created_at: string
  updated_at: string
}

export const TICKET_SELECT = '*, contact:contacts(id, name, phone), category:helpdesk_categories(id, name, color)'

/** SLA targets per priority for an account (stored rows over the defaults). */
export async function loadSlaTargets(ownerId: string, db: DB = supabaseAdmin()): Promise<Record<TicketPriority, SlaTarget & { escalate_to: string | null }>> {
  const out = Object.fromEntries(TICKET_PRIORITIES.map(p => [p, { priority: p, ...DEFAULT_SLA[p], escalate_to: null }])) as Record<TicketPriority, SlaTarget & { escalate_to: string | null }>
  const { data } = await db.from('helpdesk_sla_policies').select('*').eq('user_id', ownerId)
  for (const r of data || []) {
    const pr: unknown = r.priority
    if (!isPriority(pr)) continue
    out[pr] = {
      priority: pr,
      first_response_minutes: r.first_response_minutes ?? null,
      resolution_minutes: r.resolution_minutes ?? null,
      business_hours: r.business_hours !== false,
      escalate_to: r.escalate_to ?? null,
    }
  }
  return out
}

async function addEvent(db: DB, e: { ticket_id: string; user_id: string; actor_id: string | null; type: string; body?: string | null; data?: Record<string, unknown> | null }) {
  const { error } = await db.from('helpdesk_ticket_events').insert({ ...e, body: e.body ?? null, data: e.data ?? null })
  if (error) console.error('[tickets] event insert failed:', error.message)
}

async function accountLang(db: DB, ownerId: string) {
  const { data } = await db.from('users').select('language').eq('id', ownerId).maybeSingle()
  return customerLang((data as { language?: string } | null)?.language)
}

/**
 * WhatsApp status update to the ticket's contact (when enabled on the ticket and
 * the account). Returns whether it was sent; null = the customer was to get none.
 */
async function notifyCustomerStatus(db: DB, t: TicketRow, settings: HelpdeskSettings, actorId: string | null): Promise<boolean | null> {
  if (!t.notify_customer || !settings.notify_customer || !t.contact_id) return null
  const { data: contact } = await db.from('contacts').select('name, phone').eq('id', t.contact_id).maybeSingle()
  if (!canUseWhatsApp(contact?.phone)) return null // an Instagram, Telegram … customer
  const lang = await accountLang(db, t.user_id)
  const text = customerText(lang, `status_${t.status}`, { number: t.number, subject: t.subject }, settings.status_messages?.[t.status])
  const r = await sendCrmText({ ownerId: t.user_id, to: contact!.phone, text, instanceId: t.instance_id, contactId: t.contact_id, sentBy: actorId || undefined,
    messageKind: { kind: 'helpdesk_ticket', params: [contact!.name || '', `#${t.number}`, customerText(lang, `state_${t.status}`), await businessName(t.user_id)] } })
  await addEvent(db, { ticket_id: t.id, user_id: t.user_id, actor_id: null, type: 'customer_notified', body: r.ok ? text : null, data: { status: t.status, ok: r.ok, error: r.error || null } })
  return r.ok
}

function notifyAssignee(t: Pick<TicketRow, 'id' | 'number' | 'subject' | 'assignee_id'>, actorId: string | null) {
  if (!t.assignee_id || t.assignee_id === actorId) return Promise.resolve()
  return insertCodedNotification({
    userId: t.assignee_id, type: 'info', code: 'ticket_assigned', params: { n: t.number, subject: t.subject },
    title: `Ticket #${t.number} assigned to you`, body: t.subject, link: `/dashboard/tickets/${t.id}`,
  })
}

export interface CreateTicketInput {
  subject: string
  description?: string | null
  priority?: TicketPriority
  category_id?: string | null
  contact_id?: string | null
  conversation_id?: string | null
  instance_id?: string | null
  assignee_id?: string | null
  source?: 'dashboard' | 'conversation' | 'api' | 'ai' | 'mobile'
  tags?: string[]
  notify_customer?: boolean
}

export type TicketResult = { ok: true; ticket: TicketRow } | { ok: false; status: number; error: string; code?: string; dbError?: { message?: string; code?: string } }

/** Validates links to other rows of the same account; customer and conversation must be open to the caller. */
async function checkRefs(db: DB, ownerId: string, i: Partial<CreateTicketInput>, access: RecordAccess = FULL_ACCESS): Promise<string | null> {
  if (i.contact_id) {
    const { data } = await db.from('contacts').select('id').eq('id', i.contact_id).eq('user_id', ownerId).maybeSingle()
    if (!data) return 'contact_id'
  }
  if (i.conversation_id) {
    const { data } = await db.from('conversation_assignments').select('id').eq('id', i.conversation_id).eq('owner_id', ownerId).maybeSingle()
    if (!data) return 'conversation_id'
  }
  if (i.instance_id) {
    const { data } = await db.from('whatsapp_instances').select('id').eq('id', i.instance_id).eq('user_id', ownerId).maybeSingle()
    if (!data) return 'instance_id'
  }
  if (i.category_id) {
    const { data } = await db.from('helpdesk_categories').select('id').eq('id', i.category_id).eq('user_id', ownerId).maybeSingle()
    if (!data) return 'category_id'
  }
  if (i.assignee_id && !(await isAccountPerson(ownerId, i.assignee_id))) return 'assignee_id'
  const hidden = await hiddenLink(access, { contact: i.contact_id, conversation: i.conversation_id })
  return hidden && `${hidden}_id`
}

/** `access`: who creates it (dashboard and API callers). */
export async function createTicket(ownerId: string, actorId: string | null, input: CreateTicketInput, access?: RecordAccess): Promise<TicketResult> {
  const db = supabaseAdmin()
  const bad = await checkRefs(db, ownerId, input, access)
  if (bad) return { ok: false, status: 400, error: `Invalid ${bad}`, code: 'invalid_reference' }

  // A conversation's contact / number fill in when not given.
  if (input.conversation_id && (!input.contact_id || !input.instance_id)) {
    const { data: conv } = await db.from('conversation_assignments').select('contact_id, instance_id').eq('id', input.conversation_id).maybeSingle()
    input.contact_id = input.contact_id || conv?.contact_id || null
    input.instance_id = input.instance_id || conv?.instance_id || null
  }

  const priority = input.priority || 'normal'
  const [settings, targets] = await Promise.all([getHelpdeskSettings(ownerId), loadSlaTargets(ownerId, db)])
  const now = new Date()
  const due = computeDueDates(now, targets[priority], settings.business_hours)

  const { data: num, error: numErr } = await db.rpc('helpdesk_next_ticket_number', { p_owner: ownerId })
  if (numErr || typeof num !== 'number') return { ok: false, status: 500, error: 'Could not number the ticket', dbError: numErr || undefined }

  const { data, error } = await db.from('helpdesk_tickets').insert({
    user_id: ownerId,
    number: num,
    subject: input.subject,
    description: input.description || null,
    priority,
    status: 'open',
    category_id: input.category_id || null,
    contact_id: input.contact_id || null,
    conversation_id: input.conversation_id || null,
    instance_id: input.instance_id || null,
    assignee_id: input.assignee_id || null,
    source: input.source || 'dashboard',
    tags: (input.tags || []).slice(0, 20),
    notify_customer: !!input.notify_customer,
    created_by: actorId,
    ...due,
  }).select('*').single()
  if (error || !data) return { ok: false, status: 500, error: 'Could not create the ticket', dbError: error || undefined }
  const t = data as TicketRow
  await addEvent(db, { ticket_id: t.id, user_id: ownerId, actor_id: actorId, type: 'created', body: t.description, data: { priority, source: t.source } })
  await Promise.all([notifyAssignee(t, actorId), notifyCustomerStatus(db, t, settings, actorId)])
  await import('@/lib/automation-hooks/emit').then(m => m.emitTicketCreated(ownerId, t)).catch(() => {}) // Zapier / Make: ticket.created
  return { ok: true, ticket: t }
}

export interface UpdateTicketInput {
  subject?: string
  description?: string | null
  status?: TicketStatus
  priority?: TicketPriority
  category_id?: string | null
  assignee_id?: string | null
  tags?: string[]
  notify_customer?: boolean
  /** Changed through the public API: counts as the team's answer without a person too. */
  via_api?: boolean
}

export async function updateTicket(ownerId: string, actorId: string | null, id: string, input: UpdateTicketInput): Promise<TicketResult> {
  const db = supabaseAdmin()
  const { data: cur } = await db.from('helpdesk_tickets').select('*').eq('id', id).eq('user_id', ownerId).maybeSingle()
  if (!cur) return { ok: false, status: 404, error: 'Ticket not found', code: 'not_found' }
  const before = cur as TicketRow
  const bad = await checkRefs(db, ownerId, { category_id: input.category_id, assignee_id: input.assignee_id === before.assignee_id ? null : input.assignee_id })
  if (bad) return { ok: false, status: 400, error: `Invalid ${bad}`, code: 'invalid_reference' }

  const now = new Date()
  const patch: Record<string, unknown> = { updated_at: now.toISOString() }
  const events: { type: string; data: Record<string, unknown> }[] = []
  if (input.subject !== undefined) patch.subject = input.subject
  if (input.description !== undefined) patch.description = input.description
  if (input.tags !== undefined) patch.tags = input.tags.slice(0, 20)
  if (input.notify_customer !== undefined) patch.notify_customer = input.notify_customer
  if (input.category_id !== undefined && input.category_id !== before.category_id) {
    patch.category_id = input.category_id
    events.push({ type: 'category', data: { from: before.category_id, to: input.category_id } })
  }
  if (input.assignee_id !== undefined && input.assignee_id !== before.assignee_id) {
    patch.assignee_id = input.assignee_id
    events.push({ type: 'assignee', data: { from: before.assignee_id, to: input.assignee_id } })
  }
  const settings = await getHelpdeskSettings(ownerId)
  const statusChanged = !!input.status && input.status !== before.status
  const reopened = statusChanged && DONE_STATUSES.includes(before.status) && !DONE_STATUSES.includes(input.status!)
  const newPriority = input.priority && input.priority !== before.priority ? input.priority : null
  if (newPriority) {
    patch.priority = newPriority
    events.push({ type: 'priority', data: { from: before.priority, to: newPriority } })
  }
  if (newPriority || reopened) {
    // New targets, counted from when the ticket was opened, or opened again. An answer that was given stays as it was.
    const targets = await loadSlaTargets(ownerId, db)
    const due = computeDueDates(reopened ? now : new Date(before.created_at), targets[newPriority || before.priority], settings.business_hours)
    const clock = {
      first_response_due_at: before.first_response_at ? before.first_response_due_at : due.first_response_due_at,
      resolution_due_at: due.resolution_due_at,
    }
    const late = reassessSla({ ...before, ...clock }, now)
    Object.assign(patch, clock, late)
    if (!late.escalation_level) patch.escalated_at = null
  }
  if (statusChanged) {
    const s = input.status!
    patch.status = s
    if (s === 'resolved') patch.resolved_at = now.toISOString()
    if (s === 'closed') { patch.closed_at = now.toISOString(); if (!before.resolved_at) patch.resolved_at = now.toISOString() }
    if (s === 'open' || s === 'pending' || s === 'on_hold') { patch.resolved_at = null; patch.closed_at = null }
    events.push({ type: 'status', data: { from: before.status, to: s } })
  }

  const { data, error } = await db.from('helpdesk_tickets').update(patch).eq('id', id).eq('user_id', ownerId).select('*').single()
  if (error || !data) return { ok: false, status: 500, error: 'Could not update the ticket', dbError: error || undefined }
  const t = data as TicketRow
  const status = t.status
  for (const e of events) await addEvent(db, { ticket_id: id, user_id: ownerId, actor_id: actorId, type: e.type, data: e.data })
  if (input.assignee_id !== undefined && input.assignee_id !== before.assignee_id) await notifyAssignee(t, actorId)
  if (statusChanged) {
    const told = await notifyCustomerStatus(db, t, settings, actorId)
    // An agent moving the ticket on counts as the first response, unless the customer was to hear of it and did not.
    if (!t.first_response_at && (actorId || input.via_api) && status !== 'open' && told !== false) await firstResponse(db, t)
    if (status === 'resolved' || (status === 'closed' && before.status !== 'resolved')) {
      await maybeSendSurvey({ ownerId, trigger: 'ticket', ticketId: t.id, contactId: t.contact_id, conversationId: t.conversation_id, instanceId: t.instance_id, agentId: t.assignee_id || actorId })
    }
  }
  return { ok: true, ticket: t }
}

/** The customer has the first answer: the clock stops. */
async function firstResponse(db: DB, t: TicketRow) {
  const at = new Date().toISOString()
  const { error } = await db.from('helpdesk_tickets').update({ first_response_at: at }).eq('id', t.id).is('first_response_at', null)
  if (error) console.error('[tickets] first response not saved:', error.message)
  else t.first_response_at = at
}

/**
 * Comment on a ticket. `internal` = note visible to the team only; otherwise
 * it is a reply, optionally sent to the customer on WhatsApp, and counts as
 * the first response, unless it was to be sent and was not. With `viaApi` the message is not signed with the person
 * who created the API key: they did not write it.
 */
export async function commentTicket(ownerId: string, actorId: string | null, id: string, body: string, opts: { internal?: boolean; sendToCustomer?: boolean; viaApi?: boolean } = {}):
  Promise<{ ok: true; sent: boolean; error?: string; code?: string } | { ok: false; status: number; error: string }> {
  const db = supabaseAdmin()
  const { data: cur } = await db.from('helpdesk_tickets').select('*').eq('id', id).eq('user_id', ownerId).maybeSingle()
  if (!cur) return { ok: false, status: 404, error: 'Ticket not found' }
  const t = cur as TicketRow
  let sent = false, sendError: string | undefined, sendCode: string | undefined
  const toSend = !opts.internal && !!opts.sendToCustomer && !!t.contact_id
  if (toSend) {
    const { data: contact } = await db.from('contacts').select('phone').eq('id', t.contact_id).maybeSingle()
    if (!canUseWhatsApp(contact?.phone)) sendError = sendCode = 'no_whatsapp_number'
    else {
      const r = await sendCrmText({ ownerId, to: contact!.phone, text: body, instanceId: t.instance_id, contactId: t.contact_id, sentBy: opts.viaApi ? undefined : actorId || undefined, typed: true })
      sent = r.ok
      sendError = r.ok ? undefined : r.error
      sendCode = r.ok ? undefined : r.code
    }
  }
  await addEvent(db, { ticket_id: id, user_id: ownerId, actor_id: actorId, type: opts.internal ? 'note' : 'comment', body, data: opts.internal ? null : { sent, error: sendError || null } })
  await db.from('helpdesk_tickets').update({ updated_at: new Date().toISOString() }).eq('id', id).eq('user_id', ownerId)
  // A reply by API is the team's answer too: the account's default key belongs to no person.
  if (!opts.internal && !t.first_response_at && (actorId || opts.viaApi) && (!toSend || sent)) await firstResponse(db, t)
  return { ok: true, sent, error: sendError, code: sendCode }
}

/**
 * SLA sweep (cron, every 5 min): marks breached tickets, escalates them to
 * the policy's (or the account's) manager and notifies the owner + manager.
 * Level 1 = first-response breach, level 2 = resolution breach.
 */
export async function sweepSla(now: Date): Promise<{ breached: number; escalated: number }> {
  const db = supabaseAdmin()
  const iso = now.toISOString()
  const { data, error } = await db.from('helpdesk_tickets')
    .select('*')
    .not('status', 'in', '(resolved,closed)')
    .or(`and(first_response_at.is.null,first_response_due_at.lte.${iso},escalation_level.lt.1),and(resolution_due_at.lte.${iso},escalation_level.lt.2)`)
    .order('resolution_due_at', { ascending: true })
    .limit(200)
  if (error) throw new Error(error.message)
  const planOk = new Map<string, boolean>()
  const targetsOf = new Map<string, Awaited<ReturnType<typeof loadSlaTargets>>>()
  const settingsOf = new Map<string, HelpdeskSettings>()
  let breached = 0, escalated = 0
  for (const t of (data || []) as TicketRow[]) {
    const kind = breachKind(t, now)
    if (!kind) continue
    const level = kind === 'first_response' ? 1 : 2
    if (t.escalation_level >= level) continue
    if (!planOk.has(t.user_id)) {
      // Plan not readable right now: the next run looks again.
      try { planOk.set(t.user_id, planAllows(await getUserPlanOrThrow(t.user_id), 'allow_helpdesk')) } catch { continue }
    }
    if (!planOk.get(t.user_id)) {
      // No helpdesk in the plan any more: noted without a notice, so it does not come up in every run.
      await db.from('helpdesk_tickets').update({ sla_breached: true, escalation_level: level }).eq('id', t.id).eq('escalation_level', t.escalation_level)
      continue
    }
    if (!targetsOf.has(t.user_id)) targetsOf.set(t.user_id, await loadSlaTargets(t.user_id, db))
    if (!settingsOf.has(t.user_id)) settingsOf.set(t.user_id, await getHelpdeskSettings(t.user_id))
    const target = targetsOf.get(t.user_id)![t.priority]
    const manager = target?.escalate_to || settingsOf.get(t.user_id)!.escalate_to
    const managerOk = !!manager && await isAccountPerson(t.user_id, manager)
    const patch: Record<string, unknown> = { sla_breached: true, escalation_level: level, escalated_at: iso, updated_at: iso }
    // Reassign to the manager only when it is a real change; keep the previous assignee in the event.
    if (managerOk && manager !== t.assignee_id) patch.assignee_id = manager
    const { error: upErr } = await db.from('helpdesk_tickets').update(patch).eq('id', t.id).eq('escalation_level', t.escalation_level)
    if (upErr) { console.error('[tickets] escalation update failed:', upErr.message); continue }
    breached++
    await addEvent(db, { ticket_id: t.id, user_id: t.user_id, actor_id: null, type: 'escalated', data: { kind, level, to: managerOk ? manager : null, from: t.assignee_id } })
    const title = `SLA breached: ticket #${t.number}`
    const body = `${kind === 'first_response' ? 'No first response' : 'Not resolved'} in time — ${t.subject}`
    const notice = {
      type: 'warning' as const, code: kind === 'first_response' ? 'ticket_late_reply' as const : 'ticket_late_solution' as const,
      params: { n: t.number, subject: t.subject }, title, body, link: `/dashboard/tickets/${t.id}`,
    }
    await insertCodedNotification({ userId: t.user_id, ...notice })
    if (managerOk && manager !== t.user_id) { await insertCodedNotification({ userId: manager!, ...notice }); escalated++ }
    if (t.assignee_id && t.assignee_id !== manager && t.assignee_id !== t.user_id && await isAccountPerson(t.user_id, t.assignee_id)) await insertCodedNotification({ userId: t.assignee_id, ...notice })
  }
  return { breached, escalated }
}

export const parseStatus = (v: unknown): TicketStatus | undefined => (isStatus(v) ? v : undefined)
export const parsePriority = (v: unknown): TicketPriority | undefined => (isPriority(v) ? v : undefined)
