// Field visits (roadmap #120) — pure rules shared by the API, the dashboard
// and the offline sync of the mobile app.

export const VISIT_STATUSES = ['planned', 'in_progress', 'done', 'skipped', 'cancelled'] as const
export type VisitStatus = (typeof VISIT_STATUSES)[number]
export const OUTCOMES = ['order', 'follow_up', 'no_answer', 'not_interested', 'other'] as const
export type Outcome = (typeof OUTCOMES)[number]

export interface Photo { path: string; taken_at: string | null }

/** Fields a phone may change offline. */
export interface VisitState {
  status: VisitStatus
  planned_date: string | null
  route_position: number | null
  purpose: string | null
  outcome: Outcome | null
  notes: string | null
  checkin_at: string | null
  checkin_lat: number | null
  checkin_lng: number | null
  checkin_accuracy_m: number | null
  checkout_at: string | null
  checkout_lat: number | null
  checkout_lng: number | null
  photos: Photo[]
}

// How far a visit has progressed; terminal states are 3.
const STAGE: Record<VisitStatus, number> = { planned: 0, in_progress: 1, done: 3, skipped: 2, cancelled: 2 }

export const isTerminal = (s: VisitStatus) => s === 'done' || s === 'skipped' || s === 'cancelled'

/** Allowed status moves. `reopen`: a manager may open a finished visit again; `started`: it has a check-in. */
export function canMove(from: VisitStatus, to: VisitStatus, opts: { reopen?: boolean; started?: boolean } = {}): boolean {
  if (from === to) return true
  if (from === 'done') return !!opts.reopen && (to === 'planned' || to === 'in_progress')
  if (to === 'planned') return true
  if (from === 'planned') return true
  if (from === 'in_progress') return to === 'done' || to === 'skipped' || to === 'cancelled'
  return to === 'in_progress' && !!opts.started // skipped / cancelled → back to where it was
}

/** The statuses a person may choose for a visit, its current one included. */
export const nextStatuses = (v: Pick<VisitState, 'status' | 'checkin_at'>, isManager: boolean): VisitStatus[] =>
  VISIT_STATUSES.filter(s => canMove(v.status, s, { reopen: isManager, started: !!v.checkin_at }))

/** Visits still to be made: only these count for the route. */
export const isOpenVisit = (s: VisitStatus) => s === 'planned' || s === 'in_progress'

const eq = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

export interface MergeResult { merged: VisitState; conflicts: (keyof VisitState)[] }

/**
 * Three-way merge of an offline edit. `base` is what the phone last saw,
 * `local` what it wants now, `server` the current row.
 *  - a field only the phone changed → the phone's value
 *  - a field only the server changed → the server's value
 *  - both changed (a conflict):
 *      status        the further one wins (done > skipped/cancelled > in progress > planned)
 *      notes         both kept: server text, then the phone's text
 *      photos        union (by path)
 *      checkin_*     the earlier check-in wins
 *      checkout_*    the later check-out wins
 *      anything else the server wins (the office edited it)
 */
export function mergeVisit(base: VisitState, local: VisitState, server: VisitState): MergeResult {
  const merged: VisitState = { ...server, photos: server.photos.slice() }
  const conflicts: (keyof VisitState)[] = []
  const keys = Object.keys(server) as (keyof VisitState)[]
  for (const k of keys) {
    const localChanged = !eq(local[k], base[k])
    const serverChanged = !eq(server[k], base[k])
    if (!localChanged) continue
    if (!serverChanged || eq(local[k], server[k])) { (merged as unknown as Record<string, unknown>)[k] = local[k]; continue }
    conflicts.push(k)
    switch (k) {
      case 'status':
        merged.status = STAGE[local.status] > STAGE[server.status] ? local.status : server.status
        break
      case 'notes': {
        const s = (server.notes || '').trim()
        const l = (local.notes || '').trim()
        const baseText = (base.notes || '').trim()
        const added = baseText && l.startsWith(baseText) ? l.slice(baseText.length).trim() : l
        merged.notes = s.includes(added) ? s : [s, added].filter(Boolean).join('\n\n').slice(0, 8000)
        break
      }
      case 'photos': {
        const seen = new Set(server.photos.map(p => p.path))
        merged.photos = [...server.photos, ...local.photos.filter(p => !seen.has(p.path))]
        break
      }
      default:
        break
    }
  }
  // Check-in / check-out fields move together.
  if (conflicts.some(k => k.startsWith('checkin_'))) {
    const takeLocal = local.checkin_at && (!server.checkin_at || Date.parse(local.checkin_at) < Date.parse(server.checkin_at))
    const src = takeLocal ? local : server
    merged.checkin_at = src.checkin_at; merged.checkin_lat = src.checkin_lat; merged.checkin_lng = src.checkin_lng; merged.checkin_accuracy_m = src.checkin_accuracy_m
  }
  if (conflicts.some(k => k.startsWith('checkout_'))) {
    const takeLocal = local.checkout_at && (!server.checkout_at || Date.parse(local.checkout_at) > Date.parse(server.checkout_at))
    const src = takeLocal ? local : server
    merged.checkout_at = src.checkout_at; merged.checkout_lat = src.checkout_lat; merged.checkout_lng = src.checkout_lng
  }
  // A visit with a check-out is done, unless it ended skipped / cancelled.
  if (merged.checkout_at && !isTerminal(merged.status)) merged.status = 'done'
  else if (merged.checkin_at && merged.status === 'planned') merged.status = 'in_progress'
  return { merged, conflicts }
}

const num = (v: unknown, min: number, max: number): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN
  return Number.isFinite(n) && n >= min && n <= max ? n : null
}
const str = (v: unknown, max: number): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null)
const iso = (v: unknown): string | null => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null)
export const isIsoDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`))

/** Visit state from a request body / an offline payload (unknown keys ignored, missing → defaults). */
export function visitState(raw: Record<string, unknown>, fallback?: VisitState): VisitState {
  const f = fallback || emptyVisit()
  const has = (k: string) => raw[k] !== undefined
  const photos = has('photos') && Array.isArray(raw.photos)
    ? (raw.photos as unknown[]).slice(0, 20).map(p => ({ path: str((p as Photo)?.path, 200) || '', taken_at: iso((p as Photo)?.taken_at) })).filter(p => p.path)
    : f.photos
  return {
    status: has('status') && (VISIT_STATUSES as readonly string[]).includes(String(raw.status)) ? raw.status as VisitStatus : f.status,
    planned_date: has('planned_date') ? (isIsoDate(raw.planned_date) ? raw.planned_date : null) : f.planned_date,
    route_position: has('route_position') ? num(raw.route_position, 0, 1000) : f.route_position,
    purpose: has('purpose') ? str(raw.purpose, 200) : f.purpose,
    outcome: has('outcome') ? ((OUTCOMES as readonly string[]).includes(String(raw.outcome)) ? raw.outcome as Outcome : null) : f.outcome,
    notes: has('notes') ? str(raw.notes, 8000) : f.notes,
    checkin_at: has('checkin_at') ? iso(raw.checkin_at) : f.checkin_at,
    checkin_lat: has('checkin_lat') ? num(raw.checkin_lat, -90, 90) : f.checkin_lat,
    checkin_lng: has('checkin_lng') ? num(raw.checkin_lng, -180, 180) : f.checkin_lng,
    checkin_accuracy_m: has('checkin_accuracy_m') ? num(raw.checkin_accuracy_m, 0, 100000) : f.checkin_accuracy_m,
    checkout_at: has('checkout_at') ? iso(raw.checkout_at) : f.checkout_at,
    checkout_lat: has('checkout_lat') ? num(raw.checkout_lat, -90, 90) : f.checkout_lat,
    checkout_lng: has('checkout_lng') ? num(raw.checkout_lng, -180, 180) : f.checkout_lng,
    photos,
  }
}

export function emptyVisit(): VisitState {
  return {
    status: 'planned', planned_date: null, route_position: null, purpose: null, outcome: null, notes: null,
    checkin_at: null, checkin_lat: null, checkin_lng: null, checkin_accuracy_m: null,
    checkout_at: null, checkout_lat: null, checkout_lng: null, photos: [],
  }
}

/** A check-in time may not be in the future (5 min clock skew allowed) nor older than 7 days (offline). */
export function plausibleTime(at: string | null, now: Date = new Date()): boolean {
  if (!at) return true
  const t = Date.parse(at)
  return t <= now.getTime() + 5 * 60_000 && t >= now.getTime() - 7 * 86400_000
}

// ── Map filters ──────────────────────────────────────────────────────────────

export type LastVisitFilter = 'any' | 'never' | '30' | '60' | '90'

/** Whether a contact matches the "last visit" filter (days since the last finished visit). */
export function matchesLastVisit(lastVisitAt: string | null, f: LastVisitFilter, now: Date = new Date()): boolean {
  if (f === 'any') return true
  if (f === 'never') return !lastVisitAt
  if (!lastVisitAt) return true // never visited counts as "not visited in N days"
  return now.getTime() - Date.parse(lastVisitAt) >= Number(f) * 86400_000
}
