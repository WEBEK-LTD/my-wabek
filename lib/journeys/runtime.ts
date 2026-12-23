// CRM journeys — live runtime (server only): enrolling contacts, moving
// enrolments with the interpreter, the every-minute cron and inbound events.
//
// Enrolments are claimed with a conditional update on locked_until, so two
// cron runs (or a cron run and an inbound reply) never move one enrolment at
// the same time. Each enrolment stays on the journey version it started on.
import { supabaseAdmin } from '@/lib/supabase'
import { isMissingDbObject, warnMissingOnce } from '@/lib/db-compat'
import { personalize } from '@/lib/campaign-templates'
import { phoneVariants } from '@/lib/wa-smart-send'
import { countryOfPhone } from '@/lib/number-health/countries'
import { safeTz } from '@/lib/number-health/send-window'
import { advance, newEnrolmentState, type EnrolmentState, type JourneyEvent, type StepInput } from './interpreter'
import { liveEffects } from './effects'
import { journeyAccess, underLimit } from './plan'
import { loadAccountSettings, monthStartIso, normalizeJourneySettings, type DB } from './server'
import { FINISHED_STATUSES, type ContactSnap, type JGraph } from './types'

const LOCK_MS = 2 * 60_000
const MAX_TRACE_ROWS = 40

export interface JourneyRow {
  id: string; user_id: string; name: string; status: string; published_version: number
  trigger_type: string | null; trigger_config: Record<string, unknown> | null; trigger_cursor: string | null
  settings: Record<string, unknown> | null
}

interface EnrolmentRow {
  id: string; user_id: string; journey_id: string; version: number; contact_id: string | null; phone: string | null
  status: string; current_node: string | null; wait_until: string | null; wait_event: string | null; waiting_since: string | null
  vars: Record<string, unknown> | null; path: string[] | null; steps: number | null; entered_at: string
}

// ── Contacts ──────────────────────────────────────────────────────────────────

const CONTACT_COLS = 'id, phone, name, email, tags, lifecycle_stage, lead_score, variables, opted_out'

export function toSnap(row: Record<string, unknown> | null, phone?: string | null): ContactSnap | null {
  if (!row && !phone) return null
  const r = row || {}
  return {
    id: (r.id as string) || null,
    phone: String(r.phone || phone || '').replace(/[^0-9]/g, ''),
    name: (r.name as string) || null,
    email: (r.email as string) || null,
    tags: Array.isArray(r.tags) ? (r.tags as string[]) : [],
    lifecycle_stage: (r.lifecycle_stage as string) || null,
    lead_score: Number(r.lead_score) || 0,
    variables: r.variables && typeof r.variables === 'object' ? (r.variables as Record<string, unknown>) : {},
    opted_out: r.opted_out === true,
  }
}

export async function loadContact(db: DB, userId: string, ref: { contactId?: string | null; phone?: string | null }): Promise<ContactSnap | null> {
  if (ref.contactId) {
    const { data } = await db.from('contacts').select(CONTACT_COLS).eq('id', ref.contactId).eq('user_id', userId).maybeSingle()
    if (data) return toSnap(data)
  }
  if (ref.phone) {
    const { data } = await db.from('contacts').select(CONTACT_COLS).eq('user_id', userId).in('phone', phoneVariants(ref.phone)).limit(1)
    if (data?.[0]) return toSnap(data[0])
  }
  return null
}

// ── Versions (cached for a minute) ────────────────────────────────────────────

const graphCache = new Map<string, { g: JGraph; exp: number }>()
export async function versionGraph(db: DB, journeyId: string, version: number): Promise<JGraph | null> {
  const key = `${journeyId}:${version}`
  const hit = graphCache.get(key)
  if (hit && hit.exp > Date.now()) return hit.g
  const { data } = await db.from('journey_versions').select('graph').eq('journey_id', journeyId).eq('version', version).maybeSingle()
  if (!data?.graph) return null
  const g = data.graph as JGraph
  graphCache.set(key, { g, exp: Date.now() + 60_000 })
  if (graphCache.size > 500) graphCache.clear()
  return g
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

/** Claim, advance and save one enrolment. Returns the new status, or null when it could not be claimed. */
export async function processEnrolment(db: DB, enrolmentId: string, input: StepInput): Promise<string | null> {
  const now = new Date()
  const { data: claimed } = await db.from('journey_enrolments')
    .update({ locked_until: new Date(now.getTime() + LOCK_MS).toISOString() })
    .eq('id', enrolmentId).in('status', ['active', 'waiting'])
    .or(`locked_until.is.null,locked_until.lt.${now.toISOString()}`)
    .select('*')
  const row = (claimed?.[0] || null) as EnrolmentRow | null
  if (!row) return null
  const unlock = (patch: Record<string, unknown> = {}) => db.from('journey_enrolments').update({ ...patch, locked_until: null, updated_at: new Date().toISOString() }).eq('id', row.id)
  try {
    const graph = await versionGraph(db, row.journey_id, row.version)
    if (!graph) { await unlock({ status: 'failed', last_error: 'version_missing', finished_at: new Date().toISOString() }); return 'failed' }
    const { data: journey } = await db.from('journeys').select('id, status, settings').eq('id', row.journey_id).maybeSingle()
    // Paused journeys hold their enrolments where they are (replies are not claimed either).
    if (!journey || journey.status === 'paused') { await unlock(); return row.status }
    if (journey.status === 'archived') { await unlock({ status: 'cancelled', finished_at: new Date().toISOString(), last_error: 'journey_archived' }); return 'cancelled' }

    const contact = (await loadContact(db, row.user_id, { contactId: row.contact_id, phone: row.phone })) || toSnap(null, row.phone)
    if (!contact?.phone) { await unlock({ status: 'failed', last_error: 'contact_missing', finished_at: new Date().toISOString() }); return 'failed' }
    const account = await loadAccountSettings(db, row.user_id)
    const env = {
      graph, contact, now: () => Date.now(), personalize, seed: row.id,
      tz: safeTz(countryOfPhone(contact.phone)?.tz || 'UTC'),
      effects: liveEffects({ db, userId: row.user_id, journeyId: row.journey_id, enrolmentId: row.id, journeySettings: normalizeJourneySettings(journey.settings), account, now: () => Date.now() }),
    }
    const r = await advance(env, stateOf(row), input)
    const s = r.state
    const finished = FINISHED_STATUSES.includes(s.status)
    await unlock({
      status: s.status, current_node: s.node, vars: s.vars, path: s.path, steps: s.steps,
      wait_until: s.waitUntil ? new Date(s.waitUntil).toISOString() : null,
      wait_event: s.waitEvent, waiting_since: s.waitingSince ? new Date(s.waitingSince).toISOString() : null,
      goal_checked_at: new Date().toISOString(),
      last_error: s.status === 'failed' ? String(r.trace.find(t => t.kind === 'error')?.detail?.reason || 'failed') : null,
      ...(finished ? { finished_at: new Date().toISOString() } : {}),
    })
    // Stats + trace.
    await bump(db, row, r.entered, 'entered')
    await bump(db, row, r.failedNodes, 'failed')
    if (s.status === 'converted') {
      await bump(db, row, s.path, 'converted')
      const { data: j } = await db.from('journeys').select('converted_total').eq('id', row.journey_id).maybeSingle()
      if (j) await db.from('journeys').update({ converted_total: (Number(j.converted_total) || 0) + 1 }).eq('id', row.journey_id)
    }
    if (s.status === 'exited' && r.endedAt) await bump(db, row, [r.endedAt], 'exited')
    if (s.status === 'failed' && r.endedAt) await bump(db, row, [r.endedAt], 'failed')
    const rows = r.trace.filter(t => t.kind !== 'enter').slice(0, MAX_TRACE_ROWS).map(t => ({
      user_id: row.user_id, journey_id: row.journey_id, enrolment_id: row.id, contact_id: contact.id, node_id: t.nodeId, kind: t.kind, detail: t.detail || {}, created_at: new Date(t.at).toISOString(),
    }))
    if (rows.length) await db.from('journey_events').insert(rows)
    return s.status
  } catch (e) {
    console.error('[journeys] step failed:', (e as Error)?.message)
    await unlock({ last_error: ((e as Error)?.message || 'error').slice(0, 300), wait_until: new Date(Date.now() + 5 * 60_000).toISOString() })
    return 'error'
  }
}

// ── Enrolling ────────────────────────────────────────────────────────────────

export type EnrolRefusal = 'inactive' | 'plan' | 'month_cap' | 'max_enrolments' | 'max_active' | 'reentry' | 'cooldown' | 'opted_out' | 'no_contact' | 'no_version'

/**
 * Enrol a contact in a journey (published version) and run its first steps.
 * `run: false` leaves the first step to the cron (bulk / polled triggers).
 */
export async function enrolContact(db: DB, journey: JourneyRow, contact: ContactSnap, opts: { source: string; vars?: Record<string, unknown>; run?: boolean }): Promise<{ ok: true; id: string; status: string } | { ok: false; reason: EnrolRefusal }> {
  if (journey.status !== 'active' || !journey.published_version) return { ok: false, reason: 'inactive' }
  if (!contact.phone) return { ok: false, reason: 'no_contact' }
  const settings = normalizeJourneySettings(journey.settings)
  if (contact.opted_out && settings.skip_opted_out) return { ok: false, reason: 'opted_out' }
  const access = await journeyAccess(journey.user_id)
  if (!access.journeys) return { ok: false, reason: 'plan' }
  if (access.maxEnrolmentsMonth >= 0) {
    const { count } = await db.from('journey_enrolments').select('id', { count: 'exact', head: true }).eq('user_id', journey.user_id).gte('entered_at', monthStartIso())
    if (!underLimit(access.maxEnrolmentsMonth, count || 0)) return { ok: false, reason: 'month_cap' }
  }
  // Re-entry rules (per contact).
  const who = contact.id ? `contact_id.eq.${contact.id},phone.eq.${contact.phone}` : `phone.eq.${contact.phone}`
  const { data: prev } = await db.from('journey_enrolments').select('id, status, entered_at, finished_at')
    .eq('journey_id', journey.id).or(who).order('entered_at', { ascending: false }).limit(1)
  const last = prev?.[0]
  if (last) {
    const running = last.status === 'active' || last.status === 'waiting'
    if (settings.reentry === 'never') return { ok: false, reason: 'reentry' }
    if (settings.reentry === 'after_finish' && running) return { ok: false, reason: 'reentry' }
    if (settings.reentry_cooldown_days > 0 && Date.parse(last.entered_at as string) > Date.now() - settings.reentry_cooldown_days * 86_400_000) return { ok: false, reason: 'cooldown' }
  }
  if (settings.max_enrolments > 0) {
    const { count } = await db.from('journey_enrolments').select('id', { count: 'exact', head: true }).eq('journey_id', journey.id)
    if ((count || 0) >= settings.max_enrolments) return { ok: false, reason: 'max_enrolments' }
  }
  if (settings.max_active > 0) {
    const { count } = await db.from('journey_enrolments').select('id', { count: 'exact', head: true }).eq('journey_id', journey.id).in('status', ['active', 'waiting'])
    if ((count || 0) >= settings.max_active) return { ok: false, reason: 'max_active' }
  }
  const graph = await versionGraph(db, journey.id, journey.published_version)
  if (!graph) return { ok: false, reason: 'no_version' }
  const st = newEnrolmentState(graph, opts.vars || {})
  const { data, error } = await db.from('journey_enrolments').insert({
    user_id: journey.user_id, journey_id: journey.id, version: journey.published_version, contact_id: contact.id, phone: contact.phone,
    status: 'active', current_node: st.node, vars: st.vars, trigger_source: opts.source.slice(0, 40),
  }).select('id').single()
  if (error) throw new Error(error.message)
  const { data: j } = await db.from('journeys').select('enrolled_total').eq('id', journey.id).maybeSingle()
  if (j) await db.from('journeys').update({ enrolled_total: (Number(j.enrolled_total) || 0) + 1 }).eq('id', journey.id)
  if (opts.run === false) return { ok: true, id: data.id, status: 'active' }
  const status = await processEnrolment(db, data.id, { kind: 'start' })
  return { ok: true, id: data.id, status: status || 'active' }
}

const JOURNEY_COLS = 'id, user_id, name, status, published_version, trigger_type, trigger_config, trigger_cursor, settings'

/** Active journeys of an account with this trigger type. */
async function activeJourneys(db: DB, userId: string, triggerType: string): Promise<JourneyRow[]> {
  const { data, error } = await db.from('journeys').select(JOURNEY_COLS).eq('user_id', userId).eq('status', 'active').eq('trigger_type', triggerType)
  if (error) { if (isMissingDbObject(error)) return []; throw new Error(error.message) }
  return (data || []) as JourneyRow[]
}

// ── Events from the app (API events, forms, replies) ──────────────────────────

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
  try {
    const db = supabaseAdmin()
    const contact = await loadContact(db, userId, who)
    if (!contact) return out
    const triggerType = event.type === 'api_event' ? 'trigger.api_event' : event.type === 'form_submitted' ? 'trigger.form_submitted' : null
    if (triggerType) {
      for (const j of await activeJourneys(db, userId, triggerType)) {
        const cfg = j.trigger_config || {}
        if (event.type === 'api_event' && String(cfg.event || '').toLowerCase() !== String(event.name || '').toLowerCase()) continue
        if (event.type === 'form_submitted' && cfg.page_id && cfg.page_id !== (event.data || {}).page_id) continue
        const r = await enrolContact(db, j, contact, { source: event.type, vars: { ...(event.data || {}), ...(event.name ? { event: event.name } : {}) } })
        if (r.ok) out.enrolled++
      }
    }
    out.moved = await deliverToWaiting(db, userId, contact, event)
  } catch (e) {
    if (!isMissingDbObject(e)) console.error('[journeys] event failed:', (e as Error)?.message)
  }
  return out
}

async function deliverToWaiting(db: DB, userId: string, contact: ContactSnap, event: JourneyEvent): Promise<number> {
  const who = contact.id ? `contact_id.eq.${contact.id},phone.eq.${contact.phone}` : `phone.eq.${contact.phone}`
  const { data, error } = await db.from('journey_enrolments').select('id, wait_event').eq('user_id', userId).eq('status', 'waiting').or(who).limit(50)
  if (error) { if (isMissingDbObject(error)) return 0; throw new Error(error.message) }
  let moved = 0
  for (const e of data || []) {
    const before = e.wait_event
    const st = await processEnrolment(db, e.id, { kind: 'event', event })
    if (st && (st !== 'waiting' || before !== null)) moved++
  }
  return moved
}

/**
 * Inbound WhatsApp reply (webhook / WA Web events, just before the bots): a
 * contact that a journey is waiting on to reply. Returns true when a journey
 * claimed the reply — the bots then stay silent, so exactly one flow answers.
 */
export async function handleJourneyReply(p: { userId: string; from: string; text: string | null | undefined; contactId: string | null }): Promise<boolean> {
  try {
    const db = supabaseAdmin()
    const who = p.contactId ? `contact_id.eq.${p.contactId},phone.in.(${phoneVariants(p.from).join(',')})` : `phone.in.(${phoneVariants(p.from).join(',')})`
    const { data, error } = await db.from('journey_enrolments').select('id, journey_id').eq('user_id', p.userId).eq('status', 'waiting').eq('wait_event', 'reply').or(who).limit(10)
    if (error) { if (!isMissingDbObject(error)) console.error('[journeys] reply lookup failed:', error.message); else warnMissingOnce('journey_enrolments (migration 280)', error); return false }
    if (!data?.length) return false
    // Only journeys that are running claim the reply.
    const { data: live } = await db.from('journeys').select('id').in('id', Array.from(new Set(data.map(d => d.journey_id)))).eq('status', 'active')
    const liveIds = new Set((live || []).map(j => j.id))
    let claimed = false
    for (const e of data.filter(d => liveIds.has(d.journey_id))) {
      const st = await processEnrolment(db, e.id, { kind: 'event', event: { type: 'reply', text: String(p.text || '') } })
      if (st) claimed = true
    }
    return claimed
  } catch (e) {
    console.error('[journeys] reply hook failed:', (e as Error)?.message)
    return false
  }
}

// ── Cron ─────────────────────────────────────────────────────────────────────

/** Enrolments whose wait is over (or new ones not started yet). */
async function runDue(db: DB, deadline: number): Promise<number> {
  const nowIso = new Date().toISOString()
  const { data, error } = await db.from('journey_enrolments').select('id')
    .in('status', ['active', 'waiting']).lte('wait_until', nowIso).order('wait_until', { ascending: true }).limit(60)
  if (error) throw error
  const { data: fresh } = await db.from('journey_enrolments').select('id').eq('status', 'active').is('wait_until', null)
    .lt('updated_at', new Date(Date.now() - 30_000).toISOString()).limit(30)
  let n = 0
  for (const e of [...(data || []), ...(fresh || [])]) {
    if (Date.now() > deadline) break
    if (await processEnrolment(db, e.id, { kind: 'tick' })) n++
  }
  return n
}

/** Waiting enrolments: goals and polled events (order paid, deal won, tag) every 10 minutes. */
async function sweepWaiting(db: DB, deadline: number): Promise<number> {
  const cutoff = new Date(Date.now() - 10 * 60_000).toISOString()
  const { data } = await db.from('journey_enrolments').select('id').eq('status', 'waiting')
    .or(`goal_checked_at.is.null,goal_checked_at.lt.${cutoff}`).order('goal_checked_at', { ascending: true, nullsFirst: true }).limit(40)
  let n = 0
  for (const e of data || []) {
    if (Date.now() > deadline) break
    await processEnrolment(db, e.id, { kind: 'tick' })
    n++
  }
  return n
}

/** Polled entry triggers: segment entered, tag added, date field, deal stage, order paid. */
async function pollTriggers(db: DB, deadline: number): Promise<number> {
  const { data: journeys, error } = await db.from('journeys').select(JOURNEY_COLS).eq('status', 'active')
    .in('trigger_type', ['trigger.segment_entered', 'trigger.tag_added', 'trigger.date_field', 'trigger.deal_stage', 'trigger.order_paid']).limit(200)
  if (error) throw error
  let enrolled = 0
  for (const j of (journeys || []) as JourneyRow[]) {
    if (Date.now() > deadline) break
    try { enrolled += await pollOne(db, j) } catch (e) { console.error('[journeys] trigger poll failed:', j.id, (e as Error)?.message) }
  }
  return enrolled
}

const SEEN_BATCH = 200

async function markSeenAndEnrol(db: DB, j: JourneyRow, rows: Record<string, unknown>[], key: string, enrol: boolean, vars: (r: Record<string, unknown>) => Record<string, unknown> = () => ({})): Promise<number> {
  if (!rows.length) return 0
  const ids = rows.map(r => r.id as string)
  const { data: seen } = await db.from('journey_seen').select('contact_id').eq('journey_id', j.id).eq('key', key).in('contact_id', ids)
  const seenSet = new Set((seen || []).map(s => s.contact_id))
  const fresh = rows.filter(r => !seenSet.has(r.id as string))
  if (!fresh.length) return 0
  await db.from('journey_seen').upsert(fresh.map(r => ({ journey_id: j.id, user_id: j.user_id, contact_id: r.id, key })), { onConflict: 'journey_id,contact_id,key', ignoreDuplicates: true })
  if (!enrol) return 0
  let n = 0
  for (const r of fresh) {
    const snap = toSnap(r)
    if (snap && (await enrolContact(db, j, snap, { source: j.trigger_type || 'poll', vars: vars(r), run: false })).ok) n++
  }
  return n
}

async function pollOne(db: DB, j: JourneyRow): Promise<number> {
  const cfg = j.trigger_config || {}
  const cursor = j.trigger_cursor || new Date().toISOString()
  // First pass after publishing: contacts already in the segment / with the tag are only
  // marked as seen, unless the journey asks to include them.
  const baseline = !(j.settings || {})._baseline_done
  const includeExisting = cfg.include_existing === true
  const finishBaseline = async () => { if (baseline) await db.from('journeys').update({ settings: { ...(j.settings || {}), _baseline_done: true } }).eq('id', j.id) }

  if (j.trigger_type === 'trigger.segment_entered' || j.trigger_type === 'trigger.tag_added') {
    let q = db.from('contacts').select(CONTACT_COLS).eq('user_id', j.user_id)
    if (j.trigger_type === 'trigger.tag_added') q = q.contains('tags', [String(cfg.tag || '')])
    else {
      const { data: seg } = await db.from('contact_segments').select('conditions, operator').eq('id', String(cfg.segment_id || '')).eq('user_id', j.user_id).maybeSingle()
      if (!seg) return 0
      const { applySegmentConditions, cleanSegmentConditions } = await import('@/lib/segments')
      const conds = cleanSegmentConditions(Array.isArray(seg.conditions) ? seg.conditions : [])
      if (!conds) return 0
      q = applySegmentConditions(q, conds, seg.operator === 'OR' ? 'OR' : 'AND')
    }
    // Contacts not seen yet, oldest first, in batches.
    let total = 0
    for (let page = 0; page < 5; page++) {
      const { data: rows } = await q.order('created_at', { ascending: true }).range(page * SEEN_BATCH, page * SEEN_BATCH + SEEN_BATCH - 1)
      if (!rows?.length) break
      total += await markSeenAndEnrol(db, j, rows as Record<string, unknown>[], '', !baseline || includeExisting)
      if (rows.length < SEEN_BATCH) break
    }
    await finishBaseline()
    return total
  }

  if (j.trigger_type === 'trigger.date_field') {
    // Contacts whose date field (+offset) is today in UTC, from the configured time on.
    const now = new Date()
    const [hh, mm] = String(cfg.time || '10:00').split(':').map(Number)
    if (now.getUTCHours() * 60 + now.getUTCMinutes() < (hh || 0) * 60 + (mm || 0)) return 0
    const target = new Date(now.getTime() - (Number(cfg.offset_days) || 0) * 86_400_000)
    const ymd = target.toISOString().slice(0, 10)
    const md = ymd.slice(5)
    const field = String(cfg.field || 'birthday')
    const { data: rows } = await db.from('contacts').select(CONTACT_COLS).eq('user_id', j.user_id)
      .not(`variables->>${field}`, 'is', null).limit(2000)
    const due = (rows || []).filter(r => {
      const v = String(((r.variables || {}) as Record<string, unknown>)[field] || '').slice(0, 10)
      return cfg.yearly === false ? v === ymd : v.slice(5) === md && /^\d{4}-\d{2}-\d{2}$/.test(v)
    })
    return markSeenAndEnrol(db, j, due as Record<string, unknown>[], ymd, true, r => ({ [field]: ((r.variables || {}) as Record<string, unknown>)[field] }))
  }

  const nowIso = new Date().toISOString()
  let enrolled = 0
  if (j.trigger_type === 'trigger.deal_stage') {
    const { data: deals } = await db.from('crm_deals').select('id, title, value, currency, contact_id, stage_changed_at, created_at')
      .eq('user_id', j.user_id).eq('stage_id', String(cfg.stage_id || '')).not('contact_id', 'is', null)
      .or(`stage_changed_at.gt.${cursor},created_at.gt.${cursor}`).limit(200)
    for (const d of deals || []) {
      const c = await loadContact(db, j.user_id, { contactId: d.contact_id as string })
      if (c && (await enrolContact(db, j, c, { source: 'deal_stage', vars: { deal_id: d.id, deal_title: d.title, deal_value: d.value, currency: d.currency }, run: false })).ok) enrolled++
    }
  }
  if (j.trigger_type === 'trigger.order_paid') {
    const paidOrders = () => db.from('commerce_orders').select('id, number, total, currency, contact_id, customer_phone, paid_at')
      .eq('user_id', j.user_id).gt('paid_at', cursor).lte('paid_at', nowIso)
    // Not the orders a store sent without asking for messages (migration 464).
    let { data: orders, error } = await paidOrders().eq('quiet', false).limit(200)
    if (isMissingDbObject(error)) ({ data: orders } = await paidOrders().limit(200))
    for (const o of orders || []) {
      if (Number(cfg.min_total) > 0 && Number(o.total) < Number(cfg.min_total)) continue
      const c = await loadContact(db, j.user_id, { contactId: o.contact_id as string | null, phone: o.customer_phone as string | null })
      if (c && (await enrolContact(db, j, c, { source: 'order_paid', vars: { order_id: o.id, order_number: o.number, order_total: o.total, currency: o.currency }, run: false })).ok) enrolled++
    }
  }
  await db.from('journeys').update({ trigger_cursor: nowIso }).eq('id', j.id)
  return enrolled
}

/** Every minute: due steps, waiting sweeps, polled triggers. Housekeeping now and then. */
export async function runJourneyCron(opts: { budgetMs?: number } = {}): Promise<Record<string, number> | { missing: true }> {
  const db = supabaseAdmin()
  const deadline = Date.now() + (opts.budgetMs ?? 20_000)
  try {
    const triggered = await pollTriggers(db, deadline - 8000)
    const due = await runDue(db, deadline - 3000)
    const swept = await sweepWaiting(db, deadline)
    if (Math.random() < 0.02) {
      await db.from('journey_events').delete().lt('created_at', new Date(Date.now() - 60 * 86_400_000).toISOString()).then(() => {}, () => {})
    }
    return { triggered, due, swept }
  } catch (e) {
    if (isMissingDbObject(e)) { warnMissingOnce('journeys (migration 280)', e); return { missing: true } }
    throw e
  }
}
