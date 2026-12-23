// CRM journeys — how contacts get into a journey without anybody asking (server only).
//
//   "Enters a segment", "Date field"             looked up by every run (pollStart)
//   "Tag added", "Order paid", "Deal stage"      rows of journey_entries, written where
//                                                it happens (migration 433; drainEntries)
//
// journey_seen lists the contacts a round of the start step is done with: they entered, were
// refused for good, or were there before the journey. Whoever only found no room is not on it
// and is tried again. A changed start step begins a new round (TriggerState.key).
import { applySegmentConditions, cleanSegmentConditions, SEGMENT_FIELDS } from '@/lib/segments'
import { enrolMany, JOURNEY_COLS, NOT_NOW, type JourneyRow } from './runtime'
import { check, isUuid, type DB } from './server'
import type { NodeConfig } from './types'

const DAY_MS = 86_400_000
/** One journey gets this long per run, then the next one has its turn. */
const SLICE_MS = 3000

const iso = (ms: number) => new Date(ms).toISOString()

/** PostgREST filters and sorts the rows of a function by selected columns only. */
const MATCH_COLS = ['id', 'created_at', ...SEGMENT_FIELDS].join(', ')

/** journeys.trigger_state. */
export interface TriggerState {
  /** The round (journey_seen.key). Missing: published before there were rounds. */
  key?: string
  /** The segment's rules at the last look. */
  conditions?: string
  /** Contacts who match and were created up to here are "already there": still being marked as seen. */
  baseline?: string
  /** "Tag added" with "Also enrol contacts who already have it": still going through them. */
  backfill?: boolean
  /** Contacts up to this id were checked for having left the segment. */
  left?: string
}

type Start = Pick<JourneyRow, 'id' | 'user_id'>
interface Segment { conditions: NonNullable<ReturnType<typeof cleanSegmentConditions>>; operator: 'AND' | 'OR' }
interface Page { data: unknown; error: unknown }

const includesExisting = (cfg: NodeConfig | null) => cfg?.include_existing === true
const tagOf = (cfg: NodeConfig | null) => String(cfg?.tag || '').trim().toLowerCase()
const rulesOf = (seg: Segment) => JSON.stringify([seg.operator, seg.conditions])

/** Null when the segment was deleted or cannot be read: nobody is in it. */
async function loadSegment(db: DB, userId: string, id: unknown): Promise<Segment | null> {
  if (!isUuid(id)) return null
  const row = check(await db.from('contact_segments').select('conditions, operator').eq('id', id).eq('user_id', userId).maybeSingle())
  const conditions = row && cleanSegmentConditions(Array.isArray(row.conditions) ? row.conditions : [])
  return conditions ? { conditions, operator: row.operator === 'OR' ? 'OR' : 'AND' } : null
}

const unseen = (db: DB, j: Start, key: string, only: { p_tag?: string; p_field?: string; p_date?: string } = {}) =>
  db.rpc('journey_unseen_contacts', { p_user: j.user_id, p_journey: j.id, p_key: key, ...only })

/** Marks who matches already (created up to `before`) as seen. False: there are more, go on another time. */
async function markExisting(db: DB, j: Start, key: string, seg: Segment, before: string, until: number): Promise<boolean> {
  for (;;) {
    const rows = check(await applySegmentConditions(unseen(db, j, key).select(MATCH_COLS), seg.conditions, seg.operator).lte('created_at', before).limit(1000)) as unknown as Array<{ id: string }>
    if (!rows.length) return true
    check(await db.from('journey_seen').upsert(rows.map(r => ({ journey_id: j.id, user_id: j.user_id, contact_id: r.id, key })), { onConflict: 'journey_id,contact_id,key', ignoreDuplicates: true }))
    if (Date.now() >= until) return false
  }
}

// ── Publishing, resuming ──────────────────────────────────────────────────────

/** What a start step listens to. Another segment, tag … is a new start step; other settings of it are not. */
function listensTo(type: string | null, cfg: NodeConfig | null): string {
  const what = type === 'trigger.segment_entered' ? cfg?.segment_id : type === 'trigger.tag_added' ? tagOf(cfg)
    : type === 'trigger.date_field' ? cfg?.field : type === 'trigger.deal_stage' ? cfg?.stage_id : ''
  return `${type} ${what || ''}`
}

/**
 * The state a journey goes live with: published as `version`, or resumed with the version it has.
 * `changed`: the start step listens to something else now.
 *
 * Contacts who are in the segment already do not enter, unless the start step asks for them. They
 * are marked before the journey goes live, so that whoever enters from then on is new; with very
 * many of them the runner marks the rest first.
 */
export async function startState(db: DB, j: JourneyRow, trig: { type: string; config: NodeConfig }, version: number, until: number): Promise<{ state: TriggerState; changed: boolean }> {
  const segment = trig.type === 'trigger.segment_entered', tag = trig.type === 'trigger.tag_added'
  const include = includesExisting(trig.config), included = includesExisting(j.trigger_config)
  const changed = !j.published_version || listensTo(j.trigger_type, j.trigger_config) !== listensTo(trig.type, trig.config)
  let state: TriggerState = { ...(j.trigger_state || {}) }
  if (changed || ((segment || tag) && include && !included)) {
    state = { key: `v${version}`, ...(tag && include ? { backfill: true } : {}) }
    // Existing contacts asked for later: everybody who has not been in the journey yet.
    if (!changed) check(await db.rpc('journey_mark_enrolled', { p_journey: j.id, p_key: state.key }))
  }
  if (tag && !include) delete state.backfill
  if (segment && !include && (changed || included || j.status !== 'active')) {
    const before = iso(Date.now())
    state.key = state.key ?? ''
    const seg = await loadSegment(db, j.user_id, trig.config.segment_id)
    if (seg) state.conditions = rulesOf(seg)
    if (seg && !(await markExisting(db, j, state.key, seg, before, until))) state.baseline = before
    else delete state.baseline
  }
  return { state, changed }
}

// ── Looked up by every run ────────────────────────────────────────────────────

/** Enrols everybody `next` brings up, page by page. 'done': nobody is left; else why it stopped. */
async function enrolUnseen(db: DB, j: JourneyRow, key: string, until: number, next: () => PromiseLike<Page>, vars?: (r: Record<string, unknown>) => Record<string, unknown>): Promise<{ enrolled: number; end: string }> {
  let enrolled = 0
  while (Date.now() < until) {
    const rows = check(await next()) as Array<Record<string, unknown>>
    if (!rows.length) return { enrolled, end: 'done' }
    const done = await enrolMany(db, j, rows.map(r => ({ contact_id: r.id as string, vars: vars?.(r) })), { source: j.trigger_type || 'poll', key, later: true })
    enrolled += done.filter(r => r.id).length
    const full = done.find(r => NOT_NOW.has(r.result))
    if (full) return { enrolled, end: full.result }
  }
  return { enrolled, end: 'time' }
}

async function pollSegment(db: DB, j: JourneyRow, s: TriggerState, until: number): Promise<number> {
  const seg = await loadSegment(db, j.user_id, (j.trigger_config || {}).segment_id)
  if (!seg) return 0
  const include = includesExisting(j.trigger_config)
  const match = <Q>(q: Q): Q => applySegmentConditions(q, seg.conditions, seg.operator)
  const rules = rulesOf(seg)
  if (s.key === undefined) {
    // Before there were rounds a run looked at the oldest 1,000 matches only: the others are not new.
    const looked = !!(j.settings || {})._baseline_done
    const { count, error } = looked ? await match(db.from('contacts').select('id', { count: 'exact', head: true }).eq('user_id', j.user_id)) : { count: 0, error: null }
    check({ data: null, error })
    if (looked ? (count || 0) > 1000 : !include) s.baseline = iso(Date.now())
    s.key = ''
  } else if (s.conditions !== rules) {
    // Somebody edited the segment: whom the new rules add did not enter it just now, and nobody comes a second time.
    if (!include) s.baseline = iso(Date.now())
    else if (s.conditions !== undefined) check(await db.rpc('journey_mark_enrolled', { p_journey: j.id, p_key: s.key }))
  }
  s.conditions = rules
  if (s.baseline) {
    if (!(await markExisting(db, j, s.key, seg, s.baseline, until))) return 0
    delete s.baseline
  }
  const key = s.key
  const { enrolled, end } = await enrolUnseen(db, j, key, until, () => match(unseen(db, j, key).select(MATCH_COLS)).order('created_at').order('id').limit(200))
  // Without the plan the journey stands still, like a paused one: who enters meanwhile does not get in later.
  if (end === 'plan' && !include) s.baseline = iso(Date.now())

  // Who has left the segment may enter again.
  for (let page = 0; page < 5 && Date.now() < until; page++) {
    let q = db.from('journey_seen').select('contact_id').eq('journey_id', j.id).eq('key', key).order('contact_id').limit(1000)
    if (s.left) q = q.gt('contact_id', s.left)
    const ids = (check(await q) as Array<{ contact_id: string }>).map(r => r.contact_id)
    if (!ids.length) { delete s.left; break }
    const still = new Set((check(await match(db.rpc('journey_contacts_by_id', { p_user: j.user_id, p_ids: ids }).select(MATCH_COLS))) as unknown as Array<{ id: string }>).map(r => r.id))
    const gone = ids.filter(id => !still.has(id))
    for (let i = 0; i < gone.length; i += 100) check(await db.from('journey_seen').delete().eq('journey_id', j.id).eq('key', key).in('contact_id', gone.slice(i, i + 100)))
    s.left = ids[ids.length - 1]
  }
  return enrolled
}

/** Contacts whose date (moved by the offset) is today in UTC, from the time of the start step on. */
async function pollDate(db: DB, j: JourneyRow, s: TriggerState, until: number): Promise<number> {
  const cfg = j.trigger_config || {}
  const now = new Date()
  const [hh, mm] = String(cfg.time || '10:00').split(':').map(Number)
  if (now.getUTCHours() * 60 + now.getUTCMinutes() < (hh || 0) * 60 + (mm || 0)) return 0
  const day = iso(now.getTime() - (Number(cfg.offset_days) || 0) * DAY_MS).slice(0, 10)
  const field = String(cfg.field || 'birthday')
  // Born on 29 February: on the 28th when the year has no 29th.
  const monthDay = day.endsWith('-02-28') && new Date(Date.parse(day) + DAY_MS).getUTCDate() === 1 ? '02-(28|29)' : day.slice(5)
  const only = { p_field: field, p_date: cfg.yearly === false ? `^${day}` : `^\\d{4}-${monthDay}` }
  const key = s.key ? `${s.key}:${day}` : day
  return (await enrolUnseen(db, j, key, until, () => unseen(db, j, key, only).select('id, variables').order('id').limit(200),
    r => ({ [field]: ((r.variables || {}) as Record<string, unknown>)[field] }))).enrolled
}

/** "Also enrol contacts who already have the tag". New ones come through journey_entries. */
async function backfillTag(db: DB, j: JourneyRow, s: TriggerState, until: number): Promise<number> {
  const key = s.key ?? ''
  const { enrolled, end } = await enrolUnseen(db, j, key, until, () => unseen(db, j, key, { p_tag: tagOf(j.trigger_config) }).select('id, created_at').order('created_at').order('id').limit(200))
  if (end === 'done') delete s.backfill
  return enrolled
}

/** One look at the start step of a journey; its trigger_cursor is the time of the last one. Returns how many entered. */
export async function pollStart(db: DB, j: JourneyRow, deadline: number): Promise<number> {
  const until = Math.min(deadline, Date.now() + SLICE_MS)
  const before = JSON.stringify(j.trigger_state || {})
  const s: TriggerState = JSON.parse(before)
  try {
    return await (j.trigger_type === 'trigger.segment_entered' ? pollSegment : j.trigger_type === 'trigger.date_field' ? pollDate : backfillTag)(db, j, s, until)
  } finally {
    // After an error too: it goes to the back of the queue. Another version may have gone live meanwhile.
    const { error } = await db.from('journeys').update({ trigger_cursor: iso(Date.now()), ...(JSON.stringify(s) !== before ? { trigger_state: s } : {}) }).eq('id', j.id).eq('published_version', j.published_version)
    if (error) console.error('[journeys] start step state not saved:', j.id, error.message)
  }
}

// ── What happened: tags, paid orders, deal stages ─────────────────────────────

interface OpenEntry { id: number; journey_id: string; contact_id: string | null; vars: Record<string, unknown> }

/** Works off journey_entries. Entries of a journey that is full stay for later. */
export async function drainEntries(db: DB, until: number): Promise<number> {
  let enrolled = 0
  const later = new Set<string>()
  while (Date.now() < until) {
    const open = check(await db.rpc('journey_open_entries', { p_limit: 150, p_skip: Array.from(later) })) as OpenEntry[]
    if (!open.length) break
    const ids = Array.from(new Set(open.map(e => e.journey_id)))
    const journeys = check(await db.from('journeys').select(JOURNEY_COLS).in('id', ids)) as unknown as JourneyRow[]
    for (const id of ids) {
      if (Date.now() >= until) break
      const j = journeys.find(x => x.id === id)
      try {
        if (!j) { later.add(id); continue }
        const done = await enrolMany(db, j, open.filter(e => e.journey_id === id).map(e => ({ contact_id: e.contact_id, vars: e.vars, entry: e.id })), {
          source: j.trigger_type === 'trigger.order_paid' ? 'order_paid' : j.trigger_type === 'trigger.deal_stage' ? 'deal_stage' : j.trigger_type || 'poll',
          // While existing contacts are let in as well, nobody comes in twice.
          key: j.trigger_state?.backfill ? j.trigger_state.key ?? '' : null, later: true,
        })
        enrolled += done.filter(r => r.id).length
        if (done.some(r => NOT_NOW.has(r.result))) later.add(id)
        // Without the plan the journey stands still, like a paused one: only the last two days count when it is back.
        if (done[0]?.result === 'plan') check(await db.from('journey_entries').delete().eq('journey_id', id).is('done_at', null).lt('created_at', iso(Date.now() - 2 * DAY_MS)))
      } catch (e) {
        later.add(id)
        console.error('[journeys] entries failed:', id, (e as Error)?.message)
      }
    }
  }
  return enrolled
}
