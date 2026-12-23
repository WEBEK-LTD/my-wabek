// Deal-stage automation (#29) — the rule engine. Server-only.
//
// Event triggers (deal created / stage entered / stage exited / won / lost,
// lifecycle changed, tag added) come from crm_automation_events, written by
// database triggers whatever changed the row (dashboard, API, bots, imports,
// connectors). Time triggers (deal idle N days in a stage, task overdue,
// customer did not reply to our quote / message in N days) are scanned. Each
// run is logged in crm_automation_runs with one outcome per action.
//
// Safety: an event is claimed before it runs (exactly once across overlapping
// runners); time triggers fire once per thing (dedupe_key), and "no reply to
// our message" once until the customer writes again; one rule runs at most
// MAX_RUNS_PER_ENTITY_DAY times a day for the same deal / contact (stops loops
// such as "tag added → add tag").
import { randomUUID } from 'node:crypto'
import { isMissingDbObject, warnMissingOnce } from '@/lib/db-compat'
import { safeFetch } from '@/lib/security'
import { signWebhookBody } from '@/lib/outgoing-webhooks'
import { updateDeal, serializeDeal } from '@/lib/crm/deals'
import { setLifecycle } from '@/lib/crm/server'
import { notifyTaskAssigned } from '@/lib/crm/notify'
import { publicContact, publicTask } from '@/lib/crm/v1'
import type { CrmDeal } from '@/lib/crm/types'
import {
  conditionsHold, dedupe, eventMatchesRule, fillTemplate, isOurMessage, messageVars, triggersForEvent, MAX_RUNS_PER_ENTITY_DAY, OUR_MESSAGE_FILTER,
  type ContactFacts, type DealFacts, type QueuedEvent, type RuleAction, type RuleCondition, type RuleTrigger, type TriggerConfig,
} from './logic'
import type { AutomationPlan } from './plan-fields'
import { personName, type DB } from './server'
import { pickSendInstance, sendToContact } from './send'
import { clip, notifyPerson } from './notify'
import { assignNewDeal, chooseMember, loadTeamState } from './assignment'
import { loadSettingsSafe } from './server'
import { enroll, stopForDeal } from './sequences'

export interface RuleRow {
  id: string; user_id: string; name: string; is_active: boolean; trigger: RuleTrigger
  trigger_config: TriggerConfig; conditions: RuleCondition[]; actions: RuleAction[]; run_count: number
}

export interface ActionOutcome { type: string; ok: boolean; code?: string; info?: string }

interface Subject {
  deal: (CrmDeal & Record<string, unknown>) | null
  contact: (Record<string, unknown> & { id: string; phone: string }) | null
  task: Record<string, unknown> | null
}

const DEAL_COLS = '*'
const CONTACT_COLS = 'id, phone, name, email, tags, source, source_detail, lifecycle_stage, lifecycle_changed_at, lead_score, lead_score_updated_at, owner_id, variables, opted_out, is_blocked, created_at, updated_at'

async function loadSubject(db: DB, ownerId: string, ids: { dealId?: string | null; contactId?: string | null; taskId?: string | null }): Promise<Subject> {
  const s: Subject = { deal: null, contact: null, task: null }
  if (ids.taskId) {
    const { data } = await db.from('crm_tasks').select('*').eq('id', ids.taskId).eq('user_id', ownerId).maybeSingle()
    s.task = data || null
    ids = { dealId: ids.dealId || (data?.deal_id as string | null), contactId: ids.contactId || (data?.contact_id as string | null) }
  }
  if (ids.dealId) {
    const { data } = await db.from('crm_deals').select(DEAL_COLS).eq('id', ids.dealId).eq('user_id', ownerId).maybeSingle()
    s.deal = (data as Subject['deal']) || null
  }
  const contactId = ids.contactId || (s.deal?.contact_id as string | null) || null
  if (contactId) {
    const { data } = await db.from('contacts').select(CONTACT_COLS).eq('id', contactId).eq('user_id', ownerId).maybeSingle()
    s.contact = (data as Subject['contact']) || null
  }
  return s
}

const dealFacts = (d: Subject['deal']): DealFacts | null => d ? {
  id: d.id, pipeline_id: d.pipeline_id, stage_id: d.stage_id, value: Number(d.value) || 0, source: d.source || null,
  owner_member_id: d.owner_member_id, status: d.status, title: d.title,
} : null
const contactFacts = (c: Subject['contact']): ContactFacts | null => c ? {
  id: c.id, phone: c.phone, name: (c.name as string) || null, source: (c.source as string) || null, lifecycle_stage: (c.lifecycle_stage as string) || null,
  tags: Array.isArray(c.tags) ? (c.tags as string[]) : [], lead_score: typeof c.lead_score === 'number' ? c.lead_score : null,
  variables: (c.variables && typeof c.variables === 'object' ? c.variables : null) as Record<string, unknown> | null, owner_id: (c.owner_id as string) || null,
} : null

async function resolvePerson(db: DB, ownerId: string, target: unknown, s: Subject): Promise<string> {
  const dealOwner = (s.deal?.owner_member_id as string | null) || null
  const contactOwner = (s.contact?.owner_id as string | null) || null
  if (target === 'deal_owner') return dealOwner || contactOwner || ownerId
  if (target === 'contact_owner') return contactOwner || dealOwner || ownerId
  if (typeof target === 'string' && target && target !== 'account_owner' && target !== ownerId) {
    const { data } = await db.from('team_members').select('id').eq('owner_id', ownerId).eq('user_id', target).eq('status', 'active').limit(1)
    if (data?.length) return target
  }
  return ownerId
}

function subjectLink(rule: RuleRow, s: Subject): string {
  if (s.deal) return `/dashboard/crm/deals?deal=${s.deal.id}`
  if (s.task) return `/dashboard/crm/tasks?task=${s.task.id}`
  if (s.contact) return `/dashboard/crm/contacts/${s.contact.id}`
  return `/dashboard/crm/automations?rule=${rule.id}`
}

async function varsFor(db: DB, s: Subject) {
  let stageName: string | null = null
  if (s.deal?.stage_id) {
    const { data } = await db.from('crm_stages').select('name').eq('id', s.deal.stage_id).maybeSingle()
    stageName = (data?.name as string) || null
  }
  const ownerName = s.deal?.owner_member_id ? await personName(db, s.deal.owner_member_id as string) : ''
  return messageVars({ contact: contactFacts(s.contact), deal: s.deal ? { title: s.deal.title, value: Number(s.deal.value), currency: s.deal.currency } : null, stageName, ownerName })
}

/** Runs one action. Never throws. */
async function runAction(db: DB, ownerId: string, plan: AutomationPlan, rule: RuleRow, a: RuleAction & { secret?: string }, s: Subject, vars: Record<string, string>): Promise<ActionOutcome> {
  const out = (ok: boolean, code?: string, info?: string): ActionOutcome => ({ type: a.type, ok, ...(code ? { code } : {}), ...(info ? { info: info.slice(0, 200) } : {}) })
  try {
    switch (a.type) {
      case 'send_whatsapp': {
        if (!s.contact) return out(false, 'no_contact')
        const inst = await pickSendInstance(db, ownerId, a.instance_id)
        const text = fillTemplate(a.text || '', vars)
        const r = await sendToContact({
          db, ownerId, instance: inst, phone: s.contact.phone, contactId: s.contact.id,
          msg: { kind: 'text', text, template: a.template_name ? { name: a.template_name, lang: a.template_lang || 'en', params: text ? [text] : [] } : null },
          tag: { rule_id: rule.id },
        })
        return r.ok ? out(true, undefined, r.method) : out(false, r.code, r.error)
      }
      case 'create_task': {
        const assignee = await resolvePerson(db, ownerId, a.assignee, s)
        const title = fillTemplate(a.title || '', vars).slice(0, 200) || rule.name
        const { data, error } = await db.from('crm_tasks').insert({
          user_id: ownerId, title, description: a.description ? fillTemplate(a.description, vars).slice(0, 4000) : null,
          priority: a.priority || 'normal', due_at: new Date(Date.now() + (a.due_in_hours ?? 24) * 3600_000).toISOString(),
          assignee_id: assignee, created_by: null, contact_id: s.contact?.id || null, deal_id: s.deal?.id || null, kind: 'task',
        }).select('id').single()
        if (error) return out(false, 'db_error', error.message)
        await notifyTaskAssigned({ ownerId, assigneeId: assignee, byName: rule.name, taskId: data.id as string, title })
        return out(true, undefined, data.id as string)
      }
      case 'add_tag': case 'remove_tag': {
        if (!s.contact || !a.tag) return out(false, 'no_contact')
        const tags = Array.isArray(s.contact.tags) ? (s.contact.tags as string[]) : []
        const has = tags.some(t => t.toLowerCase() === a.tag!.toLowerCase())
        if ((a.type === 'add_tag') === has) return out(true, 'unchanged')
        const next = a.type === 'add_tag' ? [...tags, a.tag] : tags.filter(t => t.toLowerCase() !== a.tag!.toLowerCase())
        const { error } = await db.from('contacts').update({ tags: next, updated_at: new Date().toISOString() }).eq('id', s.contact.id).eq('user_id', ownerId)
        if (error) return out(false, 'db_error', error.message)
        s.contact.tags = next
        return out(true)
      }
      case 'change_owner': {
        let member: string | null = null
        if (a.mode === 'round_robin' || a.mode === 'load') {
          const settings = await loadSettingsSafe(db, ownerId)
          member = await chooseMember(db, ownerId, await loadTeamState(db, ownerId), {
            pool: settings.assign_pool, strategy: a.mode, cursor: settings.rr_cursor,
            respectAvailability: settings.respect_availability, useShifts: plan.allow_shifts && settings.respect_shifts,
          })
          if (member) await db.from('crm_automation_settings').upsert({ user_id: ownerId, rr_cursor: member }, { onConflict: 'user_id' })
        } else member = await resolvePerson(db, ownerId, a.mode, s)
        if (!member) return out(false, 'nobody_available')
        if (s.deal) {
          if (s.deal.owner_member_id === member) return out(true, 'unchanged')
          const d = await updateDeal(ownerId, null, s.deal.id, { owner_member_id: member })
          s.deal = d as Subject['deal']
        } else if (s.contact) {
          await db.from('contacts').update({ owner_id: member, updated_at: new Date().toISOString() }).eq('id', s.contact.id).eq('user_id', ownerId)
          s.contact.owner_id = member
        } else return out(false, 'no_subject')
        await db.from('crm_assignment_log').insert({ user_id: ownerId, deal_id: s.deal?.id || null, contact_id: s.contact?.id || null, member_id: member, reason: 'automation' })
        return out(true, undefined, member)
      }
      case 'move_stage': {
        if (!s.deal || !a.stage_id) return out(false, 'no_deal')
        if (s.deal.stage_id === a.stage_id) return out(true, 'unchanged')
        const { data: stage } = await db.from('crm_stages').select('id, pipeline_id').eq('id', a.stage_id).eq('user_id', ownerId).maybeSingle()
        if (!stage) return out(false, 'stage_gone')
        const d = await updateDeal(ownerId, null, s.deal.id, { pipeline_id: stage.pipeline_id, stage_id: stage.id })
        s.deal = d as Subject['deal']
        return out(true)
      }
      case 'set_lifecycle': {
        if (!s.contact || !a.lifecycle) return out(false, 'no_contact')
        const n = await setLifecycle(db, ownerId, [s.contact.id], a.lifecycle as never, null, 'auto')
        return out(true, n ? undefined : 'unchanged')
      }
      case 'notify': {
        const to = await resolvePerson(db, ownerId, a.assignee, s)
        const message = fillTemplate(a.message || '', vars).slice(0, 500)
        const r = await notifyPerson({
          ownerId, to, channels: a.channels || ['in_app'], code: 'crm_automation_notify', params: { rule: clip(rule.name, 80), message },
          title: `Automation: ${rule.name}`, body: message, link: subjectLink(rule, s),
          push: { kind: 'automation_notify', vars: { title_en: `Automation: ${clip(rule.name, 60)}`, title_ar: `أتمتة: ${clip(rule.name, 60)}`, title_fr: `Automatisation : ${clip(rule.name, 60)}`, title_tr: `Otomasyon: ${clip(rule.name, 60)}`, body: clip(message, 160) }, extra: s.deal ? { deal_id: s.deal.id } : {} },
          email: { title: { en: `Automation: ${rule.name}`, ar: `أتمتة: ${rule.name}`, fr: `Automatisation : ${rule.name}`, tr: `Otomasyon: ${rule.name}` }, message: { en: message } },
        })
        return out(r.in_app || r.push || r.email, r.in_app || r.push || r.email ? undefined : 'not_sent')
      }
      case 'webhook': {
        if (!a.url) return out(false, 'url_invalid')
        const body = JSON.stringify({
          event: 'crm.automation', rule: { id: rule.id, name: rule.name, trigger: rule.trigger }, fired_at: new Date().toISOString(),
          deal: s.deal ? serializeDeal(s.deal) : null, contact: s.contact ? publicContact(s.contact) : null, task: s.task ? publicTask(s.task) : null,
        })
        const ts = String(Math.floor(Date.now() / 1000))
        const headers: Record<string, string> = {
          'Content-Type': 'application/json', 'User-Agent': 'WABEK-Automation/1.0',
          'X-WABEK-Event': 'crm.automation', 'X-WABEK-Delivery': randomUUID(), 'X-WABEK-Timestamp': ts,
        }
        if (a.secret) headers['X-WABEK-Signature'] = `sha256=${signWebhookBody(a.secret, ts, body)}`
        try {
          const r = await safeFetch(a.url, { method: 'POST', headers, body, timeoutMs: 6000, maxBytes: 64 * 1024, maxRedirects: 0, httpsOnly: true })
          return r.status >= 200 && r.status < 300 ? out(true, undefined, String(r.status)) : out(false, 'http_error', String(r.status))
        } catch (e) {
          return out(false, 'unreachable', (e as Error).message)
        }
      }
      case 'enroll_sequence': {
        if (!s.contact || !a.sequence_id) return out(false, 'no_contact')
        const r = await enroll(db, { ownerId, plan, sequenceId: a.sequence_id, contactId: s.contact.id, dealId: s.deal?.id || null, by: 'rule', ruleId: rule.id })
        return r.ok ? out(true, undefined, r.enrollment.id) : out(r.code === 'already_enrolled', r.code)
      }
    }
    return out(false, 'invalid_action')
  } catch (e) {
    return out(false, 'error', (e as Error).message)
  }
}

/**
 * Claim a run (dedupe), check conditions + loop guard, run the actions, log.
 * Returns null when the run was skipped before any action (already ran /
 * conditions false / guard).
 */
export async function executeRule(db: DB, plan: AutomationPlan, rule: RuleRow, s: Subject, dedupeKey: string | null, opts: { recordSkip?: boolean } = {}): Promise<'success' | 'partial' | 'failed' | null> {
  if (!plan.allow_deal_automation) return null
  if (!conditionsHold(rule.conditions, dealFacts(s.deal), contactFacts(s.contact))) {
    // Time triggers: remember the miss so the same deal / task is not re-checked every minute.
    if (opts.recordSkip && dedupeKey) {
      await db.from('crm_automation_runs').insert({ user_id: rule.user_id, rule_id: rule.id, trigger: rule.trigger, deal_id: s.deal?.id || null, contact_id: s.contact?.id || null, task_id: (s.task?.id as string) || null, status: 'skipped', error: 'conditions', dedupe_key: dedupeKey })
    }
    return null
  }
  // Loop guard (same rule, same deal / contact, last 24 h).
  const entity = s.deal ? ['deal_id', s.deal.id] : s.contact ? ['contact_id', s.contact.id] : null
  if (entity) {
    const { count } = await db.from('crm_automation_runs').select('id', { count: 'exact', head: true })
      .eq('rule_id', rule.id).eq(entity[0], entity[1]).neq('status', 'skipped').gte('created_at', new Date(Date.now() - 86400_000).toISOString())
    if ((count || 0) >= MAX_RUNS_PER_ENTITY_DAY) {
      await db.from('crm_automation_runs').insert({ user_id: rule.user_id, rule_id: rule.id, trigger: rule.trigger, deal_id: s.deal?.id || null, contact_id: s.contact?.id || null, task_id: (s.task?.id as string) || null, status: 'skipped', error: 'loop_guard', dedupe_key: dedupeKey })
      return null
    }
  }
  const { data: run, error } = await db.from('crm_automation_runs').insert({
    user_id: rule.user_id, rule_id: rule.id, trigger: rule.trigger, deal_id: s.deal?.id || null, contact_id: s.contact?.id || null,
    task_id: (s.task?.id as string) || null, status: 'failed', dedupe_key: dedupeKey,
  }).select('id').single()
  if (error) {
    if ((error as { code?: string }).code === '23505') return null // already ran
    throw error
  }
  const vars = await varsFor(db, s)
  const detail: ActionOutcome[] = []
  for (const a of (rule.actions || []).slice(0, 10)) detail.push(await runAction(db, rule.user_id, plan, rule, a, s, vars))
  const okN = detail.filter(d => d.ok).length
  const status = okN === detail.length ? 'success' : okN ? 'partial' : 'failed'
  await db.from('crm_automation_runs').update({ status, detail, error: status === 'success' ? null : (detail.find(d => !d.ok)?.code || null) }).eq('id', run.id)
  await db.from('crm_automation_rules').update({ run_count: (rule.run_count || 0) + 1, last_run_at: new Date().toISOString() }).eq('id', rule.id)
  rule.run_count = (rule.run_count || 0) + 1
  return status
}

/* ── Event queue ──────────────────────────────────────────────────────────── */

interface EventRow { id: number; user_id: string; kind: QueuedEvent['kind']; deal_id: string | null; contact_id: string | null; data: Record<string, unknown>; attempts: number }

export async function processEvents(db: DB, planOf: (ownerId: string) => Promise<AutomationPlan>, until: number): Promise<{ events: number; runs: number; assigned: number; stopped: number }> {
  const out = { events: 0, runs: 0, assigned: 0, stopped: 0 }
  const { data: pending, error } = await db.from('crm_automation_events').select('id').is('processed_at', null).order('id').limit(60)
  if (error) {
    if (isMissingDbObject(error)) { warnMissingOnce('crm_automation_events (migration 190)', error); return out }
    throw error
  }
  if (!pending?.length) return out
  // Claim the batch in one statement.
  const { data: claimed } = await db.from('crm_automation_events').update({ processed_at: new Date().toISOString() })
    .in('id', pending.map(p => p.id)).is('processed_at', null).select('*')
  const rulesBy = new Map<string, RuleRow[]>()
  const rulesOf = async (ownerId: string) => {
    if (!rulesBy.has(ownerId)) {
      const { data } = await db.from('crm_automation_rules').select('*').eq('user_id', ownerId).eq('is_active', true).order('created_at')
      rulesBy.set(ownerId, (data || []) as RuleRow[])
    }
    return rulesBy.get(ownerId)!
  }
  const rows = ((claimed || []) as EventRow[]).sort((a, b) => a.id - b.id)
  for (let i = 0; i < rows.length; i++) {
    const ev = rows[i]
    if (Date.now() > until) {
      // Out of time: hand the rest back to the next run.
      await db.from('crm_automation_events').update({ processed_at: null }).in('id', rows.slice(i).map(r => r.id))
      break
    }
    out.events++
    try {
      const plan = await planOf(ev.user_id)
      if (ev.kind === 'deal_created' && ev.deal_id && !ev.data?.owner_member_id) {
        if (await assignNewDeal(db, ev.user_id, plan, ev.deal_id)) out.assigned++
      }
      const s = await loadSubject(db, ev.user_id, { dealId: ev.deal_id, contactId: ev.contact_id })
      if ((ev.kind === 'deal_won' || ev.kind === 'deal_lost') && s.deal) {
        out.stopped += await stopForDeal(db, ev.user_id, { id: s.deal.id, contact_id: s.deal.contact_id }, ev.kind === 'deal_won' ? 'won' : 'lost').catch(() => 0)
      }
      if (!plan.allow_deal_automation) continue
      if (ev.deal_id && !s.deal) continue // deleted meanwhile
      const triggers = triggersForEvent(ev.kind)
      for (const rule of (await rulesOf(ev.user_id)).filter(r => triggers.includes(r.trigger))) {
        if (!eventMatchesRule(rule, { kind: ev.kind, data: ev.data || {} }, s.deal)) continue
        const r = await executeRule(db, plan, rule, s, `ev:${ev.id}`)
        if (r) out.runs++
      }
    } catch (e) {
      console.error('[crm-automation] event failed:', ev.id, (e as Error).message)
      if ((ev.attempts || 0) < 3) await db.from('crm_automation_events').update({ processed_at: null, attempts: (ev.attempts || 0) + 1 }).eq('id', ev.id)
    }
  }
  return out
}

/* ── Time triggers ────────────────────────────────────────────────────────── */

const DAY = 86400_000
const LOOKBACK_DAYS = 3

async function alreadyRan(db: DB, ruleId: string, keys: string[]): Promise<Set<string>> {
  if (!keys.length) return new Set()
  const { data } = await db.from('crm_automation_runs').select('dedupe_key').eq('rule_id', ruleId).in('dedupe_key', keys)
  return new Set((data || []).map(r => r.dedupe_key as string))
}

/** Our own messages to customers, not campaigns or automatic ones (the rows still need isOurMessage). */
const ourMessages = (db: DB, ownerId: string) =>
  db.from('messages').select('id, contact_id, created_at, meta').eq('user_id', ownerId).eq('direction', 'outbound').is('campaign_id', null).or(OUR_MESSAGE_FILTER)

/**
 * Is the customer still silent about what we sent at `since`? For a message
 * (not a quote) also: we have not written to them again, and the rule has not
 * run yet in this silence, i.e. since the customer's last message.
 */
async function stillSilent(db: DB, rule: RuleRow, contactId: string, since: string, message: boolean): Promise<boolean> {
  const { data: last, error } = await db.from('messages').select('created_at').eq('user_id', rule.user_id).eq('contact_id', contactId).eq('direction', 'inbound')
    .order('created_at', { ascending: false }).limit(1)
  if (error) throw error
  const lastInbound = (last?.[0]?.created_at as string) || null
  if (lastInbound && Date.parse(lastInbound) > Date.parse(since)) return false
  if (!message) return true
  let ran = db.from('crm_automation_runs').select('id').eq('rule_id', rule.id).eq('contact_id', contactId).in('status', ['success', 'partial'])
  if (lastInbound) ran = ran.gt('created_at', lastInbound)
  const [r, n] = await Promise.all([ran.limit(1), ourMessages(db, rule.user_id).eq('contact_id', contactId).gt('created_at', since).limit(25)])
  if (r.error || n.error) throw r.error || n.error
  return !r.data?.length && !(n.data || []).some(m => isOurMessage(m.meta as Record<string, unknown> | null))
}

export async function scanTimeTriggers(db: DB, planOf: (ownerId: string) => Promise<AutomationPlan>, until: number): Promise<{ checked: number; runs: number }> {
  const out = { checked: 0, runs: 0 }
  const { data: rules, error } = await db.from('crm_automation_rules').select('*')
    .eq('is_active', true).in('trigger', ['deal_idle', 'task_overdue', 'customer_no_reply']).order('scanned_at', { ascending: true, nullsFirst: true }).limit(50)
  if (error) {
    if (isMissingDbObject(error)) return out
    throw error
  }
  for (const rule of (rules || []) as RuleRow[]) {
    if (Date.now() > until) break
    // Mark first, so rules of accounts without the feature do not hold the head of the queue.
    await db.from('crm_automation_rules').update({ scanned_at: new Date().toISOString() }).eq('id', rule.id)
    const plan = await planOf(rule.user_id)
    if (!plan.allow_deal_automation) continue
    out.checked++
    const cfg = rule.trigger_config || {}
    const now = Date.now()
    try {
      if (rule.trigger === 'deal_idle') {
        const days = Math.max(1, Number(cfg.days) || 7)
        let q = db.from('crm_deals').select('id, stage_changed_at').eq('user_id', rule.user_id).eq('status', 'open')
          .lte('stage_changed_at', new Date(now - days * DAY).toISOString()).gte('stage_changed_at', new Date(now - (days + LOOKBACK_DAYS) * DAY).toISOString())
        if (cfg.pipeline_id) q = q.eq('pipeline_id', cfg.pipeline_id)
        if (cfg.stage_id) q = q.eq('stage_id', cfg.stage_id)
        const { data } = await q.order('stage_changed_at', { ascending: false }).limit(100)
        const items = (data || []).map(d => ({ id: d.id as string, key: dedupe.idle(d.id as string, String(d.stage_changed_at)) }))
        const done = await alreadyRan(db, rule.id, items.map(i => i.key))
        for (const it of items.filter(i => !done.has(i.key)).slice(0, 20)) {
          if (Date.now() > until) break
          if (await executeRule(db, plan, rule, await loadSubject(db, rule.user_id, { dealId: it.id }), it.key, { recordSkip: true })) out.runs++
        }
      } else if (rule.trigger === 'task_overdue') {
        const { data } = await db.from('crm_tasks').select('id, due_at').eq('user_id', rule.user_id).eq('status', 'open')
          .lt('due_at', new Date(now).toISOString()).gte('due_at', new Date(now - LOOKBACK_DAYS * DAY).toISOString()).order('due_at', { ascending: false }).limit(100)
        const items = (data || []).map(t => ({ id: t.id as string, key: dedupe.overdue(t.id as string, String(t.due_at)) }))
        const done = await alreadyRan(db, rule.id, items.map(i => i.key))
        for (const it of items.filter(i => !done.has(i.key)).slice(0, 20)) {
          if (Date.now() > until) break
          if (await executeRule(db, plan, rule, await loadSubject(db, rule.user_id, { taskId: it.id }), it.key, { recordSkip: true })) out.runs++
        }
      } else if (rule.trigger === 'customer_no_reply') {
        const days = Math.max(1, Number(cfg.days) || 3)
        const from = new Date(now - (days + LOOKBACK_DAYS) * DAY).toISOString()
        const to = new Date(now - days * DAY).toISOString()
        const items: { contactId: string; dealId: string | null; key: string; since: string }[] = []
        if (cfg.scope === 'message') {
          // Our last message to the contact, with nothing after it.
          const { data, error: mErr } = await ourMessages(db, rule.user_id)
            .not('contact_id', 'is', null).gte('created_at', from).lte('created_at', to).order('created_at', { ascending: false }).limit(300)
          if (mErr) throw mErr
          const seen = new Set<string>()
          for (const m of data || []) {
            if (seen.has(m.contact_id as string) || !isOurMessage(m.meta as Record<string, unknown> | null)) continue
            seen.add(m.contact_id as string)
            items.push({ contactId: m.contact_id as string, dealId: null, key: dedupe.noReply('msg', m.id as string), since: m.created_at as string })
          }
        } else {
          const { data } = await db.from('quotes').select('id, contact_id, deal_id, sent_at').eq('user_id', rule.user_id).in('status', ['sent', 'viewed'])
            .not('contact_id', 'is', null).gte('sent_at', from).lte('sent_at', to).limit(100)
          for (const qt of data || []) items.push({ contactId: qt.contact_id as string, dealId: (qt.deal_id as string) || null, key: dedupe.noReply('quote', qt.id as string), since: qt.sent_at as string })
        }
        const done = await alreadyRan(db, rule.id, items.map(i => i.key))
        let n = 0
        for (const it of items.filter(i => !done.has(i.key))) {
          if (Date.now() > until || n >= 20) break
          if (!(await stillSilent(db, rule, it.contactId, it.since, cfg.scope === 'message'))) continue
          n++
          if (await executeRule(db, plan, rule, await loadSubject(db, rule.user_id, { contactId: it.contactId, dealId: it.dealId }), it.key, { recordSkip: true })) out.runs++
        }
      }
    } catch (e) {
      console.error('[crm-automation] time trigger failed:', rule.id, (e as Error).message)
    }
  }
  return out
}
