// CRM journeys — the every-minute run (server only; POST /api/journeys/cron).
//
// One run serves every account, so nothing in it may hold up the rest: the database brings up
// only what can be done now and lets accounts and journeys take turns (migration 432), every
// part stops at its share of the time, and what is left comes first in the next run.
import { supabaseAdmin } from '@/lib/supabase'
import { warnMissingOnce } from '@/lib/db-compat'
import { resolveProvider } from '@/lib/wa-smart-send'
import { drainEntries, pollStart } from './entry'
import { bucket } from './interpreter'
import { JOURNEY_COLS, processEnrolment, type JourneyRow } from './runtime'
import { check, NotMigrated, type DB } from './server'

/** How much is done side by side, and how much of it for one account. */
const LANES = 8
const LANES_PER_ACCOUNT = 4
const PAGE = 150
const DAY_MS = 86_400_000

const iso = (ms: number) => new Date(ms).toISOString()

/**
 * Works off what `load` brings up. Items of one lane go one after the other, and the lanes take
 * turns. More is loaded as soon as somebody has nothing to do, so a slow lane holds up nobody.
 * Ends when nothing new comes up, or at `until`.
 */
async function inLanes<T extends { id: string }>(load: () => Promise<T[]>, laneOf: (x: T) => string, until: number, run: (x: T) => Promise<void>): Promise<void> {
  const known = new Set<string>()
  const lanes = new Map<string, T[]>()
  const waiting: string[] = []
  let loading: Promise<boolean> | null = null
  let failed: unknown
  const more = async () => {
    try {
      const fresh = (await load()).filter(x => !known.has(x.id))
      for (const x of fresh) {
        known.add(x.id)
        const key = laneOf(x)
        const lane = lanes.get(key)
        if (lane) lane.push(x)
        else { lanes.set(key, [x]); waiting.push(key) }
      }
      return fresh.length > 0
    } catch (e) { failed = e; return false } finally { loading = null }
  }
  await Promise.all(Array.from({ length: LANES }, async () => {
    while (Date.now() < until) {
      const key = waiting.shift()
      if (key === undefined) {
        if (!(await (loading = loading || more()))) return
        continue
      }
      const lane = lanes.get(key)!
      const x = lane.shift()!
      try { await run(x) } catch (e) { console.error('[journeys] run:', x.id, (e as Error)?.message) }
      if (lane.length) waiting.push(key)
      else lanes.delete(key)
    }
  }))
  if (failed) throw failed
}

type Row = { id: string; user_id: string; contact_id: string | null }

/** Moves the enrolments the database brings up. No step begins after `stop`. */
async function moveAll(db: DB, fn: 'journey_due_enrolments' | 'journey_sweep_enrolments', until: number, stop: number): Promise<number> {
  let moved = 0
  const linkedByQr = new Map<string, boolean>()
  const load = async () => {
    const rows = check(await db.rpc(fn, { p_limit: PAGE })) as Row[]
    const accounts = Array.from(new Set(rows.map(r => r.user_id))).filter(id => !linkedByQr.has(id))
    if (accounts.length) {
      const numbers = check(await db.from('whatsapp_instances').select('user_id, instance_type, type').in('user_id', accounts).eq('status', 'connected')) || []
      for (const id of accounts) linkedByQr.set(id, numbers.some(n => n.user_id === id && resolveProvider(n) === 'wa_web'))
    }
    return rows
  }
  // A number linked by QR code must not send in bursts. And one contact is never moved by two
  // lanes at a time: the message limits count what was sent before.
  const laneOf = (r: Row) => (linkedByQr.get(r.user_id) ? r.user_id : `${r.user_id}:${bucket(r.contact_id || r.id) % LANES_PER_ACCOUNT}`)
  await inLanes(load, laneOf, until, async r => { if (await processEnrolment(db, r.id, { kind: 'tick' }, stop)) moved++ })
  return moved
}

/** Start steps that have to be looked up, the one that has waited longest first. */
async function pollStarts(db: DB, until: number): Promise<number> {
  const started = iso(Date.now())
  let enrolled = 0
  const load = async () => check(await db.from('journeys').select(JOURNEY_COLS).eq('status', 'active')
    .or('trigger_type.in.(trigger.segment_entered,trigger.date_field),and(trigger_type.eq.trigger.tag_added,trigger_state->>backfill.eq.true)')
    .or(`trigger_cursor.is.null,trigger_cursor.lt.${started}`)
    .order('trigger_cursor', { ascending: true, nullsFirst: true }).limit(PAGE)) as unknown as JourneyRow[]
  await inLanes(load, j => j.user_id, until, async j => { enrolled += await pollStart(db, j, until) })
  return enrolled
}

/** Every minute: due steps, contacts who enter, waiting contacts whose goal or event happened. Housekeeping now and then. */
export async function runJourneyCron(opts: { budgetMs?: number } = {}): Promise<Record<string, number> | { missing: true }> {
  const db = supabaseAdmin()
  const started = Date.now()
  const budget = opts.budgetMs ?? 16_000
  const stop = started + budget
  const by = (share: number) => started + budget * share
  const out = { triggered: 0, due: 0, swept: 0 }
  const parts: Array<[keyof typeof out, () => Promise<number>]> = [
    ['due', () => moveAll(db, 'journey_due_enrolments', by(0.5), stop)],
    ['triggered', () => drainEntries(db, by(0.65))],
    ['triggered', () => pollStarts(db, by(0.8))],
    ['swept', () => moveAll(db, 'journey_sweep_enrolments', by(0.95), stop)],
    // The first steps of whoever has just entered, and what did not fit in above.
    ['due', () => moveAll(db, 'journey_due_enrolments', stop, stop)],
  ]
  let failed: unknown
  for (const [name, part] of parts) {
    try { out[name] += await part() } catch (e) {
      if (e instanceof NotMigrated) { warnMissingOnce('journeys (migration 432)', e); return { missing: true } }
      console.error(`[journeys] run failed (${name}):`, (e as Error)?.message)
      failed = failed || e
    }
  }
  if (Math.random() < 0.02) {
    await db.from('journey_events').delete().lt('created_at', iso(started - 60 * DAY_MS))
    await db.from('journey_entries').delete().lt('done_at', iso(started - 30 * DAY_MS))
  }
  if (failed) throw failed
  return out
}
