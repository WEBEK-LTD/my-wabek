// Field visits offline store (roadmap #120).
//
// - The day's "pack" (visits + customer cards) from GET /api/field/offline is
//   kept in a JSON file, so the list, the customer cards and notes open with
//   no signal.
// - Every change is applied to the pack at once and queued as an operation
//   (file-backed). Edits to the same visit are merged into one operation that
//   keeps the last server state as its "base", so the server can merge them
//   three-way with changes made in the office meanwhile (lib/field-team/core/visits).
// - Photos are copied into the app's documents and uploaded one by one.
// Sync: POST /api/field/sync (each op id applied once on the server).
import { File, Paths } from 'expo-file-system'
import { api, ApiError } from '@/lib/api'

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

type Op =
  | { op_id: string; kind: 'visit.update'; visit_id?: string; client_id?: string; base: Partial<Visit>; base_version?: number; changes: Partial<Visit> }
  | { op_id: string; kind: 'note.create'; contact_id: string; body: string; created_at: string }
interface PhotoJob { op_id: string; visit_id: string; uri: string; taken_at: string; tries: number }
interface State { pack: Pack | null; ops: Op[]; photos: PhotoJob[]; lastSync: string | null; syncing: boolean; messages: string[] }

const STATE_KEYS = ['checkin_at', 'checkin_lat', 'checkin_lng', 'checkin_accuracy_m', 'checkout_at', 'checkout_lat', 'checkout_lng', 'status', 'outcome', 'notes', 'planned_date', 'route_position', 'purpose', 'photos'] as const

const file = (name: string) => new File(Paths.document, name)
function readJson<T>(name: string, fallback: T): T {
  try { const f = file(name); return f.exists ? (JSON.parse(f.textSync()) as T) : fallback } catch { return fallback }
}
function writeJson(name: string, v: unknown) {
  try { const f = file(name); if (!f.exists) f.create(); f.write(JSON.stringify(v)) } catch { /* storage full: the in-memory state still works */ }
}

const state: State = { pack: null, ops: [], photos: [], lastSync: null, syncing: false, messages: [] }
const listeners = new Set<() => void>()
let version = 0
const emit = () => { version++; listeners.forEach(l => l()) }
export const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } }
export const snapshotVersion = () => version
export const getState = () => state

let loaded = false
export function loadFromDisk() {
  if (loaded) return
  loaded = true
  state.pack = readJson<Pack | null>('field-pack.json', null)
  state.ops = readJson<Op[]>('field-ops.json', [])
  state.photos = readJson<PhotoJob[]>('field-photos.json', [])
  state.lastSync = state.pack?.generated_at || null
}
const persist = () => { writeJson('field-pack.json', state.pack); writeJson('field-ops.json', state.ops); writeJson('field-photos.json', state.photos) }

export const opId = () => `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`
const pick = (v: Partial<Visit>) => Object.fromEntries(STATE_KEYS.map(k => [k, v[k] ?? null]).map(([k, x]) => [k, k === 'photos' ? (x || []) : x])) as Partial<Visit>

/** Download the day's pack (keeps local unsynced edits on top). */
export async function refreshPack(date: string, scope: 'mine' | 'all' = 'mine'): Promise<void> {
  const r = await api<Omit<Pack, 'base'>>('/api/field/offline', { query: { date, scope } })
  const base: Pack['base'] = {}
  for (const v of r.visits) base[v.id] = pick(v)
  // Re-apply pending changes so the screen shows what the rep did.
  const visits = r.visits.map(v => {
    const op = state.ops.find(o => o.kind === 'visit.update' && o.visit_id === v.id) as Extract<Op, { kind: 'visit.update' }> | undefined
    return op ? { ...v, ...op.changes } : v
  })
  state.pack = { ...r, visits, base }
  state.lastSync = r.generated_at
  persist()
  emit()
}

/** Change a visit locally and queue it (edits to one visit are merged into one operation). */
export function updateVisit(id: string, changes: Partial<Visit>) {
  const pack = state.pack
  if (!pack) return
  const v = pack.visits.find(x => x.id === id)
  if (!v) return
  Object.assign(v, changes)
  if (changes.checkin_at && v.status === 'planned') v.status = 'in_progress'
  if (changes.checkout_at && (v.status === 'planned' || v.status === 'in_progress')) v.status = 'done'
  const existing = state.ops.find(o => o.kind === 'visit.update' && o.visit_id === id) as Extract<Op, { kind: 'visit.update' }> | undefined
  const statusChange = v.status !== (pack.base[id]?.status ?? v.status) ? { status: v.status } : {}
  if (existing) existing.changes = { ...existing.changes, ...changes, ...statusChange }
  else state.ops.push({ op_id: opId(), kind: 'visit.update', visit_id: id, base: pack.base[id] || pick(v), base_version: v.version, changes: { ...changes, ...statusChange } })
  persist()
  emit()
}

export function addCustomerNote(contactId: string, body: string) {
  const created = new Date().toISOString()
  state.ops.push({ op_id: opId(), kind: 'note.create', contact_id: contactId, body, created_at: created })
  const c = state.pack?.contacts.find(x => x.id === contactId)
  if (c) c.notes = [{ id: `local-${created}`, body, created_at: created }, ...c.notes]
  persist()
  emit()
}

/** Keep a photo for upload: copied into the app's documents (the camera cache can be cleared). */
export function queuePhoto(visitId: string, uri: string) {
  const id = opId()
  let stored = uri
  try {
    const src = new File(uri)
    const dest = new File(Paths.document, `field-photo-${id}.jpg`)
    src.copy(dest)
    stored = dest.uri
  } catch { /* keep the original uri */ }
  state.photos.push({ op_id: id, visit_id: visitId, uri: stored, taken_at: new Date().toISOString(), tries: 0 })
  persist()
  emit()
}

export const pendingCount = () => state.ops.length + state.photos.length

/** Send queued operations, then photos. Never throws; returns false when offline. */
export async function sync(): Promise<boolean> {
  if (state.syncing) return true
  state.syncing = true
  emit()
  try {
    if (state.ops.length) {
      const batch = state.ops.slice(0, 50)
      const r = await api<{ results: { op_id: string; ok: boolean; duplicate?: boolean; code?: string; error?: string; visit?: Visit; conflicts?: string[] }[] }>('/api/field/sync', { method: 'POST', body: { ops: batch } })
      for (const res of r.results) {
        const op = batch.find(o => o.op_id === res.op_id)
        const retry = !res.ok && (res.code === 'retry' || res.code === 'version_conflict')
        if (!retry) state.ops = state.ops.filter(o => o.op_id !== res.op_id)
        if (res.visit && state.pack) {
          // Server copy (merged) becomes the new base; newer local edits stay on top.
          const later = state.ops.find(o => o.kind === 'visit.update' && o.visit_id === res.visit!.id) as Extract<Op, { kind: 'visit.update' }> | undefined
          const i = state.pack.visits.findIndex(v => v.id === res.visit!.id)
          if (i >= 0) state.pack.visits[i] = later ? { ...res.visit, ...later.changes } : res.visit
          state.pack.base[res.visit.id] = pick(res.visit)
          if (later) { later.base = pick(res.visit); later.base_version = res.visit.version }
          if (res.conflicts?.length) state.messages.push('fv_merged')
        }
        if (!res.ok && !retry && op) state.messages.push(`refused:${res.error || res.code || ''}`)
      }
    }
    for (const job of state.photos.slice()) {
      try {
        const data = await new File(job.uri).base64()
        await api(`/api/field/visits/${job.visit_id}/photos`, { method: 'POST', body: { data, taken_at: job.taken_at, op_id: job.op_id } })
        state.photos = state.photos.filter(p => p.op_id !== job.op_id)
        try { new File(job.uri).delete() } catch { /* already gone */ }
        const v = state.pack?.visits.find(x => x.id === job.visit_id)
        if (v) v.photos = [...v.photos, { path: job.op_id, taken_at: job.taken_at }]
      } catch (e) {
        if (e instanceof ApiError && e.status === 0) throw e
        job.tries++
        if (e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 429) state.photos = state.photos.filter(p => p.op_id !== job.op_id)
      }
    }
    state.lastSync = new Date().toISOString()
    return true
  } catch {
    return false
  } finally {
    state.syncing = false
    persist()
    emit()
  }
}

export function takeMessages(): string[] { const m = state.messages; state.messages = []; return m }
