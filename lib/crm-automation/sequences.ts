// Follow-up sequences (#32). Server-only.
//
// enroll() puts a contact on a sequence (manual, rule action, public API);
// runDueSteps() (every minute) sends each due step and schedules the next;
// stopOnReply() is called by the inbound hook. Before every step the runner
// checks the stop conditions again (reply, booking, payment, deal won/lost),
// so a stop is never missed even when an event was.
import { isMissingDbObject, warnMissingOnce } from '@/lib/db-compat'
import { notifyTaskAssigned } from '@/lib/crm/notify'
import { activeOrOwner } from '@/lib/crm/server'
import { fillTemplate, isUuid, messageVars, nextOpenTime, stepDueAt, stopReason, parseBusinessHours, type StepKind, type BusinessHours } from './logic'
import { FULL_ACCESS, recordVisible, type RecordAccess } from '@/lib/governance/scope'
import { pickSendInstance, sendToContact, type SendInstance } from './send'
import type { AutomationPlan } from './plan-fields'
import type { DB } from './server'
import { perAccount } from '@/lib/take-turns'

export interface SequenceRow {
  id: string; user_id: string; name: string; is_active: boolean; instance_id: string | null
  stop_on_reply: boolean; stop_on_booking: boolean; stop_on_payment: boolean; stop_on_deal_closed: boolean
  send_window: unknown
}
export interface StepRow { id: string; sequence_id: string; position: number; delay_minutes: number; kind: StepKind; config: Record<string, unknown> }
export interface EnrollmentRow {
  id: string; user_id: string; sequence_id: string; contact_id: string; deal_id: string | null; status: string
  next_step: number; next_run_at: string | null; enrolled_at: string; last_step_id: string | null
}

export async function loadSteps(db: DB, ownerId: string, sequenceId: string): Promise<StepRow[]> {
  const { data, error } = await db.from('crm_sequence_steps').select('id, sequence_id, position, delay_minutes, kind, config')
    .eq('user_id', ownerId).eq('sequence_id', sequenceId).order('position')
  if (error) throw error
  return (data || []) as StepRow[]
}

export type EnrollError = 'not_found' | 'inactive' | 'no_steps' | 'contact_not_found' | 'opted_out' | 'already_enrolled' | 'plan_feature'

/** Enroll one contact. Returns the enrollment or an error code. */
export async function enroll(db: DB, p: {
  ownerId: string; plan: AutomationPlan; sequenceId: string; contactId: string; dealId?: string | null
  by: 'manual' | 'rule' | 'api'; byUser?: string | null; ruleId?: string | null
  /** What the caller may see; customers and deals outside it do not exist for them. */
  access?: RecordAccess
}): Promise<{ ok: true; enrollment: EnrollmentRow } | { ok: false; code: EnrollError }> {
  const access = p.access || FULL_ACCESS
  if (!p.plan.allow_sequences) return { ok: false, code: 'plan_feature' }
  const { data: seq, error } = await db.from('crm_sequences').select('*').eq('id', p.sequenceId).eq('user_id', p.ownerId).maybeSingle()
  if (error) throw error
  if (!seq) return { ok: false, code: 'not_found' }
  if (!seq.is_active) return { ok: false, code: 'inactive' }
  const steps = await loadSteps(db, p.ownerId, p.sequenceId)
  if (!steps.length) return { ok: false, code: 'no_steps' }
  const { data: contact } = await db.from('contacts').select('id, opted_out, is_blocked').eq('id', p.contactId).eq('user_id', p.ownerId).maybeSingle()
  if (!contact || !(await recordVisible(access, 'contact', contact.id))) return { ok: false, code: 'contact_not_found' }
  if (contact.opted_out || contact.is_blocked) return { ok: false, code: 'opted_out' }
  let dealId: string | null = null
  if (p.dealId) {
    const { data: deal } = await db.from('crm_deals').select('id').eq('id', p.dealId).eq('user_id', p.ownerId).maybeSingle()
    dealId = deal && await recordVisible(access, 'deal', deal.id) ? deal.id : null
  }
  const now = new Date()
  const { data: row, error: insErr } = await db.from('crm_sequence_enrollments').insert({
    user_id: p.ownerId, sequence_id: p.sequenceId, contact_id: p.contactId, deal_id: dealId, status: 'active', next_step: 0,
    next_run_at: stepDueAt(now, steps[0].delay_minutes, parseBusinessHours(seq.send_window)).toISOString(),
    enrolled_by: p.by, enrolled_by_user: p.byUser || null, rule_id: p.ruleId || null,
  }).select('*').single()
  if (insErr) {
    if ((insErr as { code?: string }).code === '23505') return { ok: false, code: 'already_enrolled' }
    throw insErr
  }
  return { ok: true, enrollment: row as EnrollmentRow }
}

/** Stop active enrollments; records a "replied" outcome on the last step sent when the customer replied. */
export async function stopEnrollments(db: DB, ownerId: string, rows: Pick<EnrollmentRow, 'id' | 'sequence_id' | 'last_step_id'>[], reason: string): Promise<number> {
  let n = 0
  for (const e of rows) {
    const { data } = await db.from('crm_sequence_enrollments').update({ status: 'stopped', stop_reason: reason, next_run_at: null, finished_at: new Date().toISOString(), updated_at: new Date().toISOString() })
      .eq('id', e.id).eq('user_id', ownerId).eq('status', 'active').select('id')
    if (!data?.length) continue
    n++
    if (reason === 'reply' && e.last_step_id) {
      await db.from('crm_sequence_deliveries').insert({ user_id: ownerId, sequence_id: e.sequence_id, enrollment_id: e.id, step_id: e.last_step_id, status: 'replied' })
    }
  }
  return n
}

/** Inbound hook: the customer wrote — stop the sequences that stop on a reply. Never throws. */
export async function stopOnReply(db: DB, ownerId: string, contactId: string): Promise<number> {
  try {
    const { data, error } = await db.from('crm_sequence_enrollments').select('id, sequence_id, last_step_id, crm_sequences!inner(stop_on_reply)')
      .eq('user_id', ownerId).eq('contact_id', contactId).eq('status', 'active').limit(20)
    if (error) throw error
    const rows = (data || []).filter(r => (r as unknown as { crm_sequences: { stop_on_reply: boolean } }).crm_sequences?.stop_on_reply)
    return rows.length ? await stopEnrollments(db, ownerId, rows as unknown as EnrollmentRow[], 'reply') : 0
  } catch (e) {
    if (isMissingDbObject(e)) warnMissingOnce('crm_sequence_enrollments (migration 192)', e)
    else console.error('[crm-automation] sequence stop failed:', (e as Error).message)
    return 0
  }
}

/** Deal won / lost (event queue): stop enrollments tied to the deal, or to its contact without a deal. */
export async function stopForDeal(db: DB, ownerId: string, deal: { id: string; contact_id: string | null }, status: 'won' | 'lost'): Promise<number> {
  const { data } = await db.from('crm_sequence_enrollments').select('id, sequence_id, last_step_id, deal_id, contact_id, crm_sequences!inner(stop_on_deal_closed)')
    .eq('user_id', ownerId).eq('status', 'active')
    .or(deal.contact_id ? `deal_id.eq.${deal.id},and(deal_id.is.null,contact_id.eq.${deal.contact_id})` : `deal_id.eq.${deal.id}`).limit(50)
  const rows = (data || []).filter(r => (r as unknown as { crm_sequences: { stop_on_deal_closed: boolean } }).crm_sequences?.stop_on_deal_closed)
  return rows.length ? stopEnrollments(db, ownerId, rows as unknown as EnrollmentRow[], status === 'won' ? 'deal_won' : 'deal_lost') : 0
}

/** The person a task or a notice is for; someone who left the account is skipped. */
export async function resolvePerson(db: DB, ownerId: string, target: unknown, dealOwner: string | null, contactOwner: string | null): Promise<string> {
  if (target === 'deal_owner') return activeOrOwner(db, ownerId, [dealOwner, contactOwner])
  if (target === 'contact_owner') return activeOrOwner(db, ownerId, [contactOwner, dealOwner])
  return isUuid(target) ? activeOrOwner(db, ownerId, [target]) : ownerId
}

/** Every-minute pass: send the due steps. */
export async function runDueSteps(db: DB, planOf: (ownerId: string) => Promise<AutomationPlan>, until: number): Promise<{ sent: number; failed: number; tasks: number; stopped: number; completed: number }> {
  const out = { sent: 0, failed: 0, tasks: 0, stopped: 0, completed: 0 }
  const seqCache = new Map<string, { seq: SequenceRow | null; steps: StepRow[]; window: BusinessHours | null }>()
  const instCache = new Map<string, SendInstance | null>()

  const handle = async (e: EnrollmentRow) => {
    // Claim: push next_run_at out so an overlapping run skips it.
    const { data: claimed } = await db.from('crm_sequence_enrollments').update({ next_run_at: new Date(Date.now() + 10 * 60_000).toISOString() })
      .eq('id', e.id).eq('status', 'active').eq('next_run_at', e.next_run_at as string).select('id')
    if (!claimed?.length) return
    const later = (minutes: number) => db.from('crm_sequence_enrollments').update({ next_run_at: new Date(Date.now() + minutes * 60_000).toISOString(), updated_at: new Date().toISOString() }).eq('id', e.id)

    try {
      if (!seqCache.has(e.sequence_id)) {
        const { data: seq, error } = await db.from('crm_sequences').select('*').eq('id', e.sequence_id).eq('user_id', e.user_id).maybeSingle()
        if (error) throw error
        seqCache.set(e.sequence_id, { seq: (seq as SequenceRow) || null, steps: seq ? await loadSteps(db, e.user_id, e.sequence_id) : [], window: seq ? parseBusinessHours(seq.send_window) : null })
      }
      const { seq, steps, window } = seqCache.get(e.sequence_id)!
      if (!seq) return
      const plan = await planOf(e.user_id)
      // Paused sequence or plan without sequences: try again later (enrollments are kept).
      if (!seq.is_active || !plan.allow_sequences) return void await later(60)
      // Outside the send window (the hours were changed since, or no day is open): wait for the next opening.
      const open = nextOpenTime(new Date(), window)
      if (open.getTime() > Date.now()) return void await later((open.getTime() - Date.now()) / 60_000)

      const { data: contact, error: cErr } = await db.from('contacts').select('id, phone, name, variables, owner_id, opted_out, is_blocked').eq('id', e.contact_id).eq('user_id', e.user_id).maybeSingle()
      if (cErr) throw cErr
      if (!contact) { await stopEnrollments(db, e.user_id, [e], 'contact_gone'); out.stopped++; return }
      if (contact.opted_out || contact.is_blocked) { await stopEnrollments(db, e.user_id, [e], 'opted_out'); out.stopped++; return }

      // Stop conditions (checked again before every step).
      // A check that failed is not "no": the step waits. Only a table this database does not have counts as nothing found.
      const since = e.enrolled_at
      const found = (r: { data: unknown[] | null; error: unknown }) => {
        if (r.error && !isMissingDbObject(r.error)) throw r.error
        return !!r.data?.length
      }
      const [replied, booked, paid, deal] = await Promise.all([
        seq.stop_on_reply ? db.from('messages').select('id').eq('user_id', e.user_id).eq('contact_id', e.contact_id).eq('direction', 'inbound').gt('created_at', since).limit(1).then(found) : false,
        seq.stop_on_booking ? db.from('appointments').select('id').eq('user_id', e.user_id).eq('contact_id', e.contact_id).gt('created_at', since).limit(1).then(found) : false,
        seq.stop_on_payment ? db.from('commerce_orders').select('id').eq('user_id', e.user_id).eq('contact_id', e.contact_id).eq('payment_status', 'paid').gt('paid_at', since).limit(1).then(found) : false,
        e.deal_id ? db.from('crm_deals').select('id, title, value, currency, status, owner_member_id, stage_id').eq('id', e.deal_id).eq('user_id', e.user_id).maybeSingle().then(r => { if (r.error) throw r.error; return r.data }) : null,
      ])
      const reason = stopReason(seq, { replied, booked, paid, dealStatus: (deal?.status as 'open' | 'won' | 'lost' | undefined) || null })
      if (reason) { await stopEnrollments(db, e.user_id, [e], reason); out.stopped++; return }

      const step = steps[e.next_step]
      if (!step) {
        await db.from('crm_sequence_enrollments').update({ status: 'completed', next_run_at: null, finished_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('id', e.id)
        out.completed++
        return
      }

      let status: 'sent' | 'failed' | 'task' = 'sent'
      let errText: string | null = null
      if (step.kind === 'task') {
        const c = step.config
        const assignee = await resolvePerson(db, e.user_id, c.assignee, (deal?.owner_member_id as string | null) || null, (contact.owner_id as string | null) || null)
        const vars = messageVars({ contact: contact as never, deal: deal as never })
        const title = fillTemplate(String(c.title || ''), vars).slice(0, 200) || seq.name
        const hours = Number(c.due_in_hours ?? 24)
        const { data: task, error: tErr } = await db.from('crm_tasks').insert({
          user_id: e.user_id, title, description: fillTemplate(String(c.description || ''), vars).slice(0, 4000) || null,
          priority: String(c.priority || 'normal'), due_at: new Date(Date.now() + hours * 3600_000).toISOString(),
          assignee_id: assignee, created_by: null, contact_id: e.contact_id, deal_id: e.deal_id, kind: 'task',
        }).select('id').single()
        if (tErr) { status = 'failed'; errText = tErr.message.slice(0, 300) }
        else {
          status = 'task'
          out.tasks++
          await notifyTaskAssigned({ ownerId: e.user_id, assigneeId: assignee, byName: seq.name, taskId: task.id as string, title })
        }
      } else {
        const key = `${e.user_id}:${seq.instance_id || 'default'}`
        if (!instCache.has(key)) instCache.set(key, await pickSendInstance(db, e.user_id, seq.instance_id))
        const c = step.config
        const vars = messageVars({ contact: contact as never, deal: deal as never })
        const tpl = c.template_name ? { name: String(c.template_name), lang: String(c.template_lang || 'en'), params: Array.isArray(c.params) ? (c.params as string[]).map(x => fillTemplate(String(x), vars)) : undefined } : null
        const r = await sendToContact({
          db, ownerId: e.user_id, instance: instCache.get(key)!, phone: contact.phone as string, contactId: e.contact_id,
          msg: step.kind === 'media'
            ? { kind: 'media', media: { url: String(c.media_url), type: String(c.media_type || 'image'), caption: fillTemplate(String(c.caption || ''), vars) }, template: tpl }
            : { kind: step.kind === 'template' ? 'template' : 'text', text: fillTemplate(String(c.text || ''), vars), template: tpl },
          tag: { sequence_id: seq.id, step_id: step.id },
        })
        if (r.ok) out.sent++
        else {
          if (r.code === 'opted_out') { await stopEnrollments(db, e.user_id, [e], 'opted_out'); out.stopped++; return }
          if (r.code === 'no_instance') return void await later(30)
          status = 'failed'; errText = `${r.code || 'send_failed'}${r.error ? `: ${r.error}` : ''}`.slice(0, 300)
          out.failed++
        }
      }
      await db.from('crm_sequence_deliveries').insert({ user_id: e.user_id, sequence_id: seq.id, enrollment_id: e.id, step_id: step.id, status, error: errText })

      const nextIndex = e.next_step + 1
      const next = steps[nextIndex]
      await db.from('crm_sequence_enrollments').update(next
        ? { next_step: nextIndex, next_run_at: stepDueAt(new Date(), next.delay_minutes, window).toISOString(), last_step_id: step.id, updated_at: new Date().toISOString() }
        : { next_step: nextIndex, status: 'completed', next_run_at: null, last_step_id: step.id, finished_at: new Date().toISOString(), updated_at: new Date().toISOString() },
      ).eq('id', e.id)
      if (!next) out.completed++
    } catch (err) {
      console.error('[crm-automation] sequence step failed:', e.id, (err as Error).message)
      await later(15)
    }
  }

  // Accounts take turns; a step that was tried leaves the queue (sent, or put off).
  while (Date.now() < until) {
    const { data, error } = await db.rpc('crm_sequence_due', { p_limit: 40, p_share: 10 })
    if (error) {
      if (isMissingDbObject(error)) { warnMissingOnce('crm_sequence_due (migration 555)', error); return out }
      throw error
    }
    const due = (data || []) as EnrollmentRow[]
    if (!due.length) break
    await perAccount(due, async mine => {
      for (const e of mine) {
        if (Date.now() > until) return
        await handle(e)
      }
    })
  }
  return out
}
