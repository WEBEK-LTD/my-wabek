// The rules of the offline visits queue, without files or network
// (tests/mobile-ops/visits-queue.test.ts). lib/field/store.ts runs them.
//
// - An operation that was sent once is never changed again: the server applies
//   an op id one time only, so a later edit put into it would be lost. Later
//   edits become a new operation.
// - What the screen shows is always the last server copy plus every change that
//   still waits, in the order the rep made them.
export type VisitStatus = 'planned' | 'in_progress' | 'done' | 'skipped' | 'cancelled'
export interface Visit {
  id: string; contact_id: string | null; rep_id: string | null; planned_date: string | null; route_position: number | null; status: VisitStatus
  purpose: string | null; outcome: string | null; notes: string | null; photos: { path: string; taken_at: string | null }[]
  checkin_at: string | null; checkin_lat: number | null; checkin_lng: number | null; checkin_accuracy_m: number | null; checkin_distance_m: number | null
  checkout_at: string | null; checkout_lat: number | null; checkout_lng: number | null; version: number; client_id: string | null
}
export interface ContactCard {
  id: string; name: string | null; phone: string; email: string | null; tags: string[] | null; lifecycle_stage: string | null
  location: { lat: number | null; lng: number | null; address: string | null; status: string } | null
  notes: { id: string; body: string; created_at: string }[]
  deals: { id: string; title: string; value: number; currency: string; stage?: { name?: string } | null }[]
}
export interface Pack { date: string; visits: Visit[]; contacts: ContactCard[]; generated_at: string; settings?: { checkin_radius_m: number }; base: Record<string, Partial<Visit>> }

export type UpdateOp = { op_id: string; kind: 'visit.update'; visit_id?: string; client_id?: string; base: Partial<Visit>; base_version?: number; changes: Partial<Visit>; sent?: true }
export type NoteOp = { op_id: string; kind: 'note.create'; contact_id: string; body: string; created_at: string; sent?: true }
export type Op = UpdateOp | NoteOp
export interface PhotoJob { op_id: string; visit_id: string; uri: string; taken_at: string; tries: number }
export interface Queue { pack: Pack | null; ops: Op[]; photos: PhotoJob[]; messages: string[] }
export interface OpResult { op_id: string; ok: boolean; duplicate?: boolean; code?: string; error?: string; visit?: Visit; conflicts?: string[]; /** Sent before and refused then. */ failed?: string }

export const STATE_KEYS = ['checkin_at', 'checkin_lat', 'checkin_lng', 'checkin_accuracy_m', 'checkout_at', 'checkout_lat', 'checkout_lng', 'status', 'outcome', 'notes', 'planned_date', 'route_position', 'purpose', 'photos'] as const
export const pickState = (v: Partial<Visit>) => Object.fromEntries(STATE_KEYS.map(k => [k, v[k] ?? (k === 'photos' ? [] : null)])) as Partial<Visit>

const updatesOf = (q: Queue, visitId: string) => q.ops.filter((o): o is UpdateOp => o.kind === 'visit.update' && o.visit_id === visitId)
const changesOf = (ops: UpdateOp[]): Partial<Visit> => Object.assign({}, ...ops.map(o => o.changes))

/** Queue a change of one visit and show it at once. */
export function changeVisit(q: Queue, id: string, changes: Partial<Visit>, newId: () => string): boolean {
  const pack = q.pack
  const i = pack ? pack.visits.findIndex(x => x.id === id) : -1
  if (!pack || i < 0) return false
  const before = pack.visits[i]
  const all: Partial<Visit> = { ...changes }
  if (!('status' in changes)) {
    if (changes.checkin_at && before.status === 'planned') all.status = 'in_progress'
    if (changes.checkout_at && (before.status === 'planned' || before.status === 'in_progress')) all.status = 'done'
  }
  pack.visits[i] = { ...before, ...all }
  const waiting = updatesOf(q, id)
  const open = waiting.find(o => !o.sent)
  if (open) open.changes = { ...open.changes, ...all }
  // What the server will hold once the operations before this one have arrived.
  else q.ops.push({ op_id: newId(), kind: 'visit.update', visit_id: id, base: { ...(pack.base[id] || pickState(before)), ...changesOf(waiting) }, base_version: before.version, changes: all })
  return true
}

/** The server's visits with the changes that still wait on top. */
export function withWaiting(q: Queue, visits: Visit[]): Visit[] {
  return visits.map(v => ({ ...v, ...changesOf(updatesOf(q, v.id)) }))
}

/** A new download of the day. */
export function putPack(q: Queue, r: Omit<Pack, 'base'>): void {
  const base: Pack['base'] = {}
  for (const v of r.visits) base[v.id] = pickState(v)
  q.pack = { ...r, visits: withWaiting(q, r.visits), base }
}

const RETRY = ['retry', 'version_conflict']

/** The server's answer to a batch. Returns how many operations are finished. */
export function applyResults(q: Queue, batch: Op[], results: OpResult[]): number {
  let done = 0
  for (const res of results) {
    const op = batch.find(o => o.op_id === res.op_id)
    if (!op) continue
    if (!res.ok && RETRY.includes(res.code || '')) continue
    q.ops = q.ops.filter(o => o.op_id !== res.op_id)
    done++
    const ok = res.ok && !res.failed
    if (!ok) q.messages.push(`refused:${res.error || res.failed || res.code || ''}`)
    if (res.conflicts?.length) q.messages.push('fv_merged')
    const id = res.visit?.id || (op.kind === 'visit.update' ? op.visit_id : undefined)
    if (!id || !q.pack) continue
    // Accepted: its copy (or, for an answer without one, what we sent) is the new base. Refused: the base stays.
    const base = res.visit ? pickState(res.visit) : { ...q.pack.base[id], ...(ok && op.kind === 'visit.update' ? op.changes : {}) }
    q.pack.base[id] = base
    const later = updatesOf(q, id)
    let from = base
    for (const o of later) {
      if (!o.sent) { o.base = from; if (res.visit) o.base_version = res.visit.version }
      from = { ...from, ...o.changes }
    }
    const i = q.pack.visits.findIndex(v => v.id === id)
    if (i >= 0) q.pack.visits[i] = { ...(res.visit || q.pack.visits[i]), ...from, photos: res.visit?.photos || q.pack.visits[i].photos }
  }
  return done
}

/** Refused for good (not found, too large…): sending it again cannot work. Signed out or no access can. */
export const photoRefused = (status: number) => status >= 400 && status < 500 && ![401, 403, 408, 409, 425, 429].includes(status)

/** Files of one person in one account (a workspace of an agency is an account of its own). */
export const storeKey = (me: { id: string; sub_account_of?: string | null } | null) => (me ? `${me.id}_${me.sub_account_of || me.id}` : null)
