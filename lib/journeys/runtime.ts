// CRM journeys — live runtime (server only): enrolling contacts, moving
// enrolments with the interpreter, events from the app and inbound replies.
// The every-minute run is lib/journeys/runner.ts; start steps that are polled
// or queued are lib/journeys/entry.ts.
//
// Enrolments are claimed with a conditional update on locked_until, so two
// runs (or a run and an inbound reply) never move one enrolment at the same
// time. Each enrolment stays on the journey version it started on.
import { supabaseAdmin } from '@/lib/supabase'
import { isMissingDbObject, warnMissingOnce } from '@/lib/db-compat'
import { personalize } from '@/lib/campaign-templates'
import { phoneVariants } from '@/lib/wa-smart-send'
import { countryOfPhone } from '@/lib/number-health/countries'
import { safeTz } from '@/lib/number-health/send-window'
import { accountTz } from '@/lib/reports/server'
import { advance, eventKey, newEnrolmentState, phoneNumber, type AdvanceResult, type EnrolmentState, type JourneyEvent, type RunEnv, type StepInput } from './interpreter'
import { liveEffects, type EventNotes } from './effects'
import { journeyAccess } from './plan'
import { insertCodedNotification } from '@/lib/notification-codes'
import { notificationText } from '@/lib/notification-text'
import { teamAudience } from '@/lib/team-recipients'
import { check, loadAccountSettings, normalizeJourneySettings, NotMigrated, type DB } from './server'
import { FINISHED_STATUSES, type ContactSnap, type JGraph } from './types'
import type { TriggerState } from './entry'

const LOCK_MS = 2 * 60_000
const RETRY_MS = 5 * 60_000
/** A wait that ended this long ago was held up: the journey was paused, or the runner behind. */
const HELD_UP_MS = 15 * 60_000
/** A request (webhook, form, API call) moves contacts itself for this long; the runner does the rest. */
const REQUEST_BUDGET_MS = 6000
const MAX_TRACE_ROWS = 40

const iso = (ms: number) => new Date(ms).toISOString()

export interface JourneyRow {
  id: string; user_id: string; name: string; status: string; published_version: number
  trigger_type: string | null; trigger_config: Record<string, unknown> | null; trigger_cursor: string | null
  trigger_state?: TriggerState | null; settings: Record<string, unknown> | null
}

interface EnrolmentRow {
  id: string; user_id: string; journey_id: string; version: number; contact_id: string | null; phone: string | null
  status: string; current_node: string | null; wait_until: string | null; wait_event: string | null; waiting_since: string | null
  vars: Record<string, unknown> | null; path: string[] | null; steps: number | null; events: EventNotes | null
}

// ── Contacts ──────────────────────────────────────────────────────────────────

const CONTACT_COLS = 'id, phone, name, email, tags, lifecycle_stage, lead_score, variables, opted_out'

export function toSnap(r: Record<string, unknown>): ContactSnap {
  const phone = String(r.phone || '')
  return {
    id: (r.id as string) || null,
    // '' for a contact without a number (Instagram, e-mail …). A hidden WhatsApp id ("…@lid") stays whole: it can be written to.
    phone: phone.includes('@') ? phone : phone.replace(/[^0-9]/g, ''),
    name: (r.name as string) || null,
    email: (r.email as string) || null,
    tags: Array.isArray(r.tags) ? (r.tags as string[]) : [],
    lifecycle_stage: (r.lifecycle_stage as string) || null,
    lead_score: Number(r.lead_score) || 0,
    variables: r.variables && typeof r.variables === 'object' ? (r.variables as Record<string, unknown>) : {},
    opted_out: r.opted_out === true,
  }
}

/** The contact, or null when there is none. Throws when it could not be looked up. */
export async function loadContact(db: DB, userId: string, ref: { contactId?: string | null; phone?: string | null }): Promise<ContactSnap | null> {
  if (ref.contactId) {
    const row = check(await db.from('contacts').select(CONTACT_COLS).eq('id', ref.contactId).eq('user_id', userId).maybeSingle())
    if (row) return toSnap(row)
  }
  if (ref.phone) {
    const rows = check(await db.from('contacts').select(CONTACT_COLS).eq('user_id', userId).in('phone', phoneVariants(ref.phone)).limit(1))
    if (rows?.[0]) return toSnap(rows[0])
  }
  return null
}

// ── Versions (cached for a minute) ────────────────────────────────────────────

const graphCache = new Map<string, { g: JGraph; exp: number }>()
export async function versionGraph(db: DB, journeyId: string, version: number): Promise<JGraph | null> {
  const key = `${journeyId}:${version}`
  const hit = graphCache.get(key)
  if (hit && hit.exp > Date.now()) return hit.g
  const data = check(await db.from('journey_versions').select('graph').eq('journey_id', journeyId).eq('version', version).maybeSingle())
  if (!data?.graph) return null
  const g = data.graph as JGraph
  graphCache.set(key, { g, exp: Date.now() + 60_000 })
  if (graphCache.size > 500) graphCache.clear()
  return g
}

// ── Plan ──────────────────────────────────────────────────────────────────────

const allowed = new Map<string, number>()
/** Does the account's plan have journeys? A yes is remembered for half a minute. */
async function planHasJourneys(userId: string): Promise<boolean> {
  if ((allowed.get(userId) || 0) > Date.now()) return true
  if (!(await journeyAccess(userId)).journeys) { allowed.delete(userId); return false }
  if (allowed.size > 5000) allowed.clear()
  allowed.set(userId, Date.now() + 30_000)
  return true
}

/** The plan no longer has journeys: the live ones stand still, and their people are told once. Somebody presses Resume later. */
export async function pauseForPlan(db: DB, userId: string): Promise<void> {
  const paused = check(await db.from('journeys').update({ status: 'paused', paused_reason: 'plan', updated_at: iso(Date.now()) })
    .eq('user_id', userId).eq('status', 'active').select('id'))
  if (!paused?.length) return
  console.log(`[journeys] plan has no journeys — paused ${paused.length} user=${userId}`)
  try {
    const notice = { type: 'warning' as const, code: 'journeys_plan_paused' as const, params: { n: paused.length }, link: '/dashboard/journeys' }
    const text = notificationText(notice, 'en')
    const audience = await teamAudience(userId, 'journeys')
    for (const id of [userId, ...Array.from(audience?.allowed || [])]) await insertCodedNotification({ userId: id, ...notice, ...text })
  } catch (e) { console.error('[journeys] plan notice failed:', (e as Error)?.message) }
}

// ── Persisting a step ────────────────────────────────────────────────────────

function stateOf(row: EnrolmentRow): EnrolmentState {
  return {
    node: row.current_node, status: row.status as EnrolmentState['status'], vars: row.vars || {}, path: row.path || [],
    waitUntil: row.wait_until ? Date.parse(row.wait_until) : null, waitEvent: row.wait_event,
    waitingSince: row.waiting_since ? Date.parse(row.waiting_since) : null, steps: row.steps || 0,
  }
}

async function bump(db: DB, row: { journey_id: string; user_id: string; version: number }, nodes: string[], field: 'entered' | 'converted' | 'exited' | 'failed') {
  const list = Array.from(new Set(nodes.filter(Boolean)))
  if (!list.length) return
  const { error } = await db.rpc('journey_bump_stat', { p_journey: row.journey_id, p_user: row.user_id, p_version: row.version, p_nodes: list, p_field: field, p_n: 1 })
  if (error) console.error('[journeys] stat bump failed:', error.message)
}

/**
 * Claim, advance and save one enrolment. Returns the new status, 'error' when it could not be moved
 * now (it is tried again), or null when there was nothing to move: somebody else is at it, it has
 * finished, or the journey is paused. No further step begins after `until`; the runner goes on there.
 */
export async function processEnrolment(db: DB, enrolmentId: string, input: StepInput, until?: number): Promise<string | null> {
  const started = Date.now()
  const { data: claimed, error: claimError } = await db.from('journey_enrolments')
    .update({ locked_until: iso(started + LOCK_MS), goal_checked_at: iso(started) })
    .eq('id', enrolmentId).in('status', ['active', 'waiting'])
    .or(`locked_until.is.null,locked_until.lt.${iso(started)}`)
    .select('*')
  if (claimError) { console.error('[journeys] claim failed:', claimError.message); return 'error' }
  const row = (claimed?.[0] || null) as EnrolmentRow | null
  if (!row) return null
  // Never over 'cancelled': somebody may stop the contact while a step runs.
  const unlock = (patch: Record<string, unknown> = {}) => db.from('journey_enrolments').update({ ...patch, locked_until: null, updated_at: iso(Date.now()) }).eq('id', row.id).in('status', ['active', 'waiting'])
  const end = async (status: 'failed' | 'cancelled', last_error: string) => { check(await unlock({ status, last_error, finished_at: iso(Date.now()) })); return status }
  let r: AdvanceResult
  let contact: ContactSnap | null
  try {
    const journey = check(await db.from('journeys').select('status, settings').eq('id', row.journey_id).maybeSingle())
    // Paused journeys hold their enrolments where they are.
    if (!journey || journey.status === 'paused') { await unlock(); return null }
    if (journey.status === 'archived') return await end('cancelled', 'journey_archived')
    if (!(await planHasJourneys(row.user_id))) { await unlock(); await pauseForPlan(db, row.user_id); return null }
    const graph = await versionGraph(db, row.journey_id, row.version)
    if (!graph) return await end('failed', 'version_missing')
    contact = await loadContact(db, row.user_id, { contactId: row.contact_id, phone: row.phone })
    if (!contact) return await end('failed', 'contact_missing')
    const account = await loadAccountSettings(db, row.user_id)
    const state = stateOf(row)
    const env: RunEnv = {
      graph, contact, now: () => Date.now(), personalize, seed: row.id,
      tz: safeTz(countryOfPhone(phoneNumber(contact))?.tz || await accountTz(db, row.user_id)),
      heldUp: state.waitUntil !== null && started - state.waitUntil > HELD_UP_MS,
      outOfTime: until ? () => Date.now() > until : undefined,
      effects: liveEffects({
        db, userId: row.user_id, journeyId: row.journey_id, enrolmentId: row.id, events: row.events || {},
        journeySettings: normalizeJourneySettings(journey.settings), account, now: () => Date.now(),
      }),
    }
    // Only the start step is behind them: goals wait for the first real step, whoever makes it.
    r = await advance(env, state, input.kind === 'tick' && state.path.length < 2 ? { kind: 'start' } : input)
    const s = r.state
    const patch = {
      status: s.status, current_node: s.node, vars: s.vars, path: s.path, steps: s.steps,
      wait_until: s.waitUntil ? iso(s.waitUntil) : s.status === 'active' ? iso(Date.now()) : null,
      wait_event: s.waitEvent, waiting_since: s.waitingSince ? iso(s.waitingSince) : null,
      last_error: s.status === 'failed' ? String(r.trace.find(t => t.kind === 'error')?.detail?.reason || 'failed') : null,
      ...(FINISHED_STATUSES.includes(s.status) ? { finished_at: iso(Date.now()) } : {}),
    }
    // Written again if need be: the messages are out, the same steps must not run twice.
    if ((await unlock(patch)).error) check(await unlock(patch))
  } catch (e) {
    const message = ((e as Error)?.message || 'error').slice(0, 300)
    console.error('[journeys] step failed:', message)
    // An error does not cut a wait short.
    const waits = row.status === 'waiting' && (!row.wait_until || Date.parse(row.wait_until) > Date.now())
    await unlock({ last_error: message, ...(waits ? {} : { wait_until: iso(Date.now() + RETRY_MS) }) })
    return 'error'
  }
  // Stats + trace.
  const { status, path } = r.state
  await bump(db, row, r.entered, 'entered')
  await bump(db, row, [...r.failedNodes, ...(status === 'failed' && r.endedAt ? [r.endedAt] : [])], 'failed')
  if (status === 'exited' && r.endedAt) await bump(db, row, [r.endedAt], 'exited')
  if (status === 'converted') {
    await bump(db, row, path, 'converted')
    const { error } = await db.rpc('journey_bump_converted', { p_journey: row.journey_id })
    if (error) console.error('[journeys] converted count failed:', error.message)
  }
  const rows = r.trace.filter(t => t.kind !== 'enter').slice(0, MAX_TRACE_ROWS).map(t => ({
    user_id: row.user_id, journey_id: row.journey_id, enrolment_id: row.id, contact_id: contact!.id, node_id: t.nodeId, kind: t.kind, detail: t.detail || {}, created_at: iso(t.at),
  }))
  if (rows.length) {
    const { error } = await db.from('journey_events').insert(rows)
    if (error) console.error('[journeys] trace not saved:', error.message)
  }
  return status
}

// ── Enrolling ────────────────────────────────────────────────────────────────

export type EnrolRefusal = 'inactive' | 'plan' | 'month_cap' | 'max_enrolments' | 'max_active' | 'reentry' | 'cooldown' | 'opted_out' | 'no_contact' | 'no_version'
/** Refusals that say nothing about the contact: the journey is full or not running, so try again later. */
export const NOT_NOW: ReadonlySet<string> = new Set<EnrolRefusal>(['inactive', 'plan', 'month_cap', 'max_enrolments', 'max_active', 'no_version'])

export interface EnrolRow { contact_id: string | null; vars?: Record<string, unknown>; /** journey_entries.id */ entry?: number }

/**
 * Put contacts into a journey (published version). The rules and limits are checked where the
 * enrolments are written, in one transaction (journey_enrol, migration 432), which also marks
 * them as seen in the round `key` of a polled start step. `later`: the runner makes the first step.
 */
export async function enrolMany(db: DB, journey: JourneyRow, rows: EnrolRow[], opts: { source: string; key?: string | null; later?: boolean }): Promise<Array<{ id: string | null; result: string }>> {
  const all = (result: EnrolRefusal) => rows.map(() => ({ id: null, result }))
  if (!rows.length) return []
  if (journey.status !== 'active' || !journey.published_version) return all('inactive')
  const access = await journeyAccess(journey.user_id)
  if (!access.journeys) { await pauseForPlan(db, journey.user_id); return all('plan') }
  const graph = await versionGraph(db, journey.id, journey.published_version)
  if (!graph) return all('no_version')
  const done = check(await db.rpc('journey_enrol', {
    p_journey: journey.id, p_version: journey.published_version, p_node: newEnrolmentState(graph).node, p_source: opts.source.slice(0, 40),
    p_rows: rows.map(r => ({ contact_id: r.contact_id, vars: newEnrolmentState(graph, r.vars).vars, ...(r.entry ? { entry: r.entry } : {}) })),
    p_rules: { ...normalizeJourneySettings(journey.settings), month_cap: access.maxEnrolmentsMonth },
    p_key: opts.key ?? null, p_later: opts.later === true,
  })) as Array<{ ord: number; enrolment: string | null; result: string }>
  return [...done].sort((a, b) => a.ord - b.ord).map(r => ({ id: r.enrolment, result: r.result }))
}

/**
 * Enrol a contact in a journey and run its first steps. `run: false` leaves the first step to the
 * runner (bulk), and so does a passed `until`.
 */
export async function enrolContact(db: DB, journey: JourneyRow, contact: Pick<ContactSnap, 'id'>, opts: { source: string; vars?: Record<string, unknown>; run?: boolean; until?: number }): Promise<{ ok: true; id: string; status: string } | { ok: false; reason: EnrolRefusal }> {
  const later = opts.run === false || (opts.until !== undefined && Date.now() > opts.until)
  const [r] = await enrolMany(db, journey, [{ contact_id: contact.id, vars: opts.vars }], { source: opts.source, later })
  if (!r?.id) return { ok: false, reason: (r?.result || 'inactive') as EnrolRefusal }
  const status = later ? null : await processEnrolment(db, r.id, { kind: 'start' }, opts.until)
  return { ok: true, id: r.id, status: status && status !== 'error' ? status : 'active' }
}

export const JOURNEY_COLS = 'id, user_id, name, status, published_version, trigger_type, trigger_config, trigger_cursor, trigger_state, settings'

// ── Events from the app (API events, forms, replies) ──────────────────────────

type Waiting = { id: string; journey_id: string; wait_event: string | null }

/**
 * Hands an event to waiting enrolments. Running journeys move at once (`taken`: there was one);
 * for the others — paused, just being moved, no time left — the event is kept (journey_note_event,
 * migration 433) and counts when the runner gets to them.
 */
async function deliver(db: DB, userId: string, rows: Waiting[], event: JourneyEvent, until: number): Promise<{ moved: number; taken: boolean }> {
  if (!rows.length) return { moved: 0, taken: false }
  const live = new Set((check(await db.from('journeys').select('id').in('id', Array.from(new Set(rows.map(r => r.journey_id)))).eq('status', 'active')) || []).map(j => j.id as string))
  const key = eventKey(event)
  const later: string[] = []
  let moved = 0
  for (const e of rows) {
    const status = live.has(e.journey_id) && Date.now() < until ? await processEnrolment(db, e.id, { kind: 'event', event }, until) : null
    if (!status || status === 'error') later.push(e.id)
    else if (status !== 'waiting' || e.wait_event === key) moved++
  }
  if (later.length) {
    check(await db.rpc('journey_note_event', {
      p_user: userId, p_ids: later, p_key: key, p_note: { ...(event.text !== undefined ? { text: event.text.slice(0, 1000) } : {}), ...(event.data ? { data: event.data } : {}) },
    }))
  }
  return { moved, taken: rows.some(e => live.has(e.journey_id)) }
}

/**
 * An event about a contact: enrols them in journeys started by it and moves
 * enrolments waiting for it. Never throws. Returns how many enrolments started
 * and how many waiting ones it moved.
 *
 *   fireJourneyEvent(ownerId, { type: 'api_event', name: 'invoice.paid', data }, { phone })
 *   fireJourneyEvent(ownerId, { type: 'form_submitted', data: { page_id } }, { contactId })
 */
export async function fireJourneyEvent(userId: string, event: JourneyEvent, who: { contactId?: string | null; phone?: string | null }): Promise<{ enrolled: number; moved: number }> {
  const out = { enrolled: 0, moved: 0 }
  const until = Date.now() + REQUEST_BUDGET_MS
  try {
    const db = supabaseAdmin()
    const contact = await loadContact(db, userId, who)
    if (!contact) return out
    // Looked up first: a journey that starts now does not wait for this very event.
    const mine = [contact.id && `contact_id.eq.${contact.id}`, contact.phone && `phone.eq.${contact.phone}`].filter(Boolean).join(',')
    const waiting = check(await db.from('journey_enrolments').select('id, journey_id, wait_event').eq('user_id', userId).eq('status', 'waiting').or(mine).limit(50)) as Waiting[]
    const triggerType = event.type === 'api_event' ? 'trigger.api_event' : event.type === 'form_submitted' ? 'trigger.form_submitted' : null
    const starts = triggerType ? check(await db.from('journeys').select(JOURNEY_COLS).eq('user_id', userId).eq('status', 'active').eq('trigger_type', triggerType)) as JourneyRow[] : []
    for (const j of starts) {
      const cfg = j.trigger_config || {}
      if (event.type === 'api_event' && String(cfg.event || '').toLowerCase() !== String(event.name || '').toLowerCase()) continue
      // One landing page, one lead form, or any of them.
      if (event.type === 'form_submitted' && ['page_id', 'form_id'].some(k => cfg[k] && cfg[k] !== (event.data || {})[k])) continue
      try {
        const r = await enrolContact(db, j, contact, { source: event.type, vars: { ...(event.data || {}), ...(event.name ? { event: event.name } : {}) }, until })
        if (r.ok) out.enrolled++
      } catch (e) { console.error('[journeys] event start failed:', j.id, (e as Error)?.message) }
    }
    out.moved = (await deliver(db, userId, waiting, event, until)).moved
  } catch (e) {
    if (!(e instanceof NotMigrated)) console.error('[journeys] event failed:', (e as Error)?.message)
  }
  return out
}

/**
 * Inbound WhatsApp reply (webhook / WA Web events, just before the bots): a
 * contact that a journey is waiting on to reply. Returns true when a journey
 * claimed the reply — the bots then stay silent, so exactly one flow answers.
 * A paused journey claims nothing, but knows of the reply when it goes on.
 */
export async function handleJourneyReply(p: { userId: string; from: string; text: string | null | undefined; contactId: string | null }): Promise<boolean> {
  try {
    const db = supabaseAdmin()
    const who = p.contactId ? `contact_id.eq.${p.contactId},phone.in.(${phoneVariants(p.from).join(',')})` : `phone.in.(${phoneVariants(p.from).join(',')})`
    const { data, error } = await db.from('journey_enrolments').select('id, journey_id, wait_event').eq('user_id', p.userId).eq('status', 'waiting').eq('wait_event', 'reply').or(who).limit(10)
    if (error) { if (!isMissingDbObject(error)) console.error('[journeys] reply lookup failed:', error.message); else warnMissingOnce('journey_enrolments (migration 280)', error); return false }
    return (await deliver(db, p.userId, (data || []) as Waiting[], { type: 'reply', text: String(p.text || '') }, Date.now() + REQUEST_BUDGET_MS)).taken
  } catch (e) {
    console.error('[journeys] reply hook failed:', (e as Error)?.message)
    return false
  }
}
