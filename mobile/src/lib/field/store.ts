// Field visits offline store (roadmap #120).
//
// - The day's "pack" (visits + customer cards) from GET /api/field/offline is
//   kept in a JSON file, so the list, the customer cards and notes open with
//   no signal.
// - Every change is applied to the pack at once and queued as an operation
//   (file-backed). Edits to the same visit are merged into one operation until
//   it is sent; it keeps the last server state as its "base", so the server can
//   merge three-way with changes made in the office meanwhile
//   (lib/field-team/core/visits). The rules are in ./queue.
// - Photos are copied into the app's documents and uploaded one by one.
// - The files belong to one person in one account: AuthProvider opens and
//   closes the store. Signing out removes the customers; work that was not
//   sent yet stays for this person and is sent after they sign in again.
// Sync: POST /api/field/sync (each op id applied once on the server).
import { File, Paths } from 'expo-file-system'
import { api, ApiError } from '@/lib/api'
import { fileNames, readJson, removeFile, writeJson } from '@/lib/disk'
import { applyResults, changeVisit, photoRefused, putPack, type Op, type OpResult, type Pack, type PhotoJob, type Queue, type Visit } from './queue'

export type { ContactCard, Pack, Visit, VisitStatus } from './queue'

interface State extends Queue { key: string | null; lastSync: string | null; syncing: boolean }

const empty = (key: string | null): State => ({ key, pack: null, ops: [], photos: [], lastSync: null, syncing: false, messages: [] })
let state: State = empty(null)
const listeners = new Set<() => void>()
let version = 0
const emit = () => { version++; listeners.forEach(l => l()) }
export const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } }
export const snapshotVersion = () => version
export const getState = () => state

const names = (key: string) => ({ pack: `field-pack-${key}.json`, ops: `field-ops-${key}.json`, photos: `field-photos-${key}.json` })
const OLD = { pack: 'field-pack.json', ops: 'field-ops.json', photos: 'field-photos.json' }

function persist(s: State = state) {
  if (!s.key) return
  const n = names(s.key)
  if (s.pack) writeJson(n.pack, s.pack)
  else removeFile(n.pack)
  if (s.ops.length) writeJson(n.ops, s.ops)
  else removeFile(n.ops)
  if (s.photos.length) writeJson(n.photos, s.photos)
  else removeFile(n.photos)
}

/** Files of app 1.1.0, which had no owner: taken over once by the person who was using it. */
function takeOver(s: State, me: string, restored: boolean) {
  const pack = readJson<Pack | null>(OLD.pack, null)
  const ops = readJson<Op[]>(OLD.ops, []), photos = readJson<PhotoJob[]>(OLD.photos, [])
  if (!pack && !ops.length && !photos.length) return
  // Signed in since the update without a break: theirs. After a new sign-in only if the visits name them.
  const theirs = restored || !!pack?.visits?.some(v => v.rep_id === me)
  if (theirs) {
    s.pack = s.pack || pack
    // 1.1.0 did not note what it had sent. Every operation counts as sent, so later edits go into new ones.
    s.ops = [...ops.map(o => ({ ...o, sent: true as const })), ...s.ops]
    s.photos = [...photos, ...s.photos]
    persist(s)
  }
  if (theirs || (!ops.length && !photos.length)) Object.values(OLD).forEach(removeFile)
}

/** Open the store of this person in this account; `restored`: the session was already there when the app started. */
export function openStore(key: string | null, restored = false) {
  if (state.key === key) return
  const s = empty(key)
  if (key) {
    const n = names(key)
    s.pack = readJson<Pack | null>(n.pack, null)
    s.ops = readJson<Op[]>(n.ops, [])
    s.photos = readJson<PhotoJob[]>(n.photos, [])
    takeOver(s, key.split('_')[0], restored)
    s.lastSync = s.pack?.generated_at || null
  }
  state = s
  emit()
}

/** Signed out: no customers stay on the phone; `forget` also drops work that was not sent (deleted account). */
export function closeStore(forget = false) {
  const { key, photos } = state
  openStore(null)
  fileNames('field-pack').forEach(removeFile)
  if (!forget || !key) return
  for (const p of photos) try { new File(p.uri).delete() } catch { /* already gone */ }
  Object.values(names(key)).forEach(removeFile)
}

export const opId = () => `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`

let applied = 0
let download = 0
/** Download the day's pack (keeps local unsynced edits on top). */
export async function refreshPack(date: string, scope: 'mine' | 'all' = 'mine'): Promise<void> {
  const s = state, mine = ++download
  let r: Omit<Pack, 'base'>, at: number
  // An operation accepted during the download may be missing in it: ask again.
  let tries = 0
  do {
    at = applied
    r = await api<Omit<Pack, 'base'>>('/api/field/offline', { query: { date, scope } })
    if (s !== state || mine !== download) return
  } while (at !== applied && ++tries < 3)
  putPack(s, r)
  s.lastSync = r.generated_at
  persist()
  emit()
}

/** Change a visit locally and queue it (edits to one visit are merged into one operation until it is sent). */
export function updateVisit(id: string, changes: Partial<Visit>) {
  if (!changeVisit(state, id, changes, opId)) return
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
  const s = state
  if (!s.key || s.syncing) return true
  s.syncing = true
  emit()
  try {
    for (let more = true; more && s.ops.length;) {
      const batch = s.ops.slice(0, 50)
      // From here on the server may have them, even if its answer never arrives: noted on the phone first.
      for (const o of batch) o.sent = true
      persist(s)
      const r = await api<{ results: OpResult[] }>('/api/field/sync', { method: 'POST', body: { ops: batch.map(({ sent: _sent, ...o }) => o) } })
      if (s !== state) return true // signed out or another account: sent again next time, the server knows the ids
      more = applyResults(s, batch, r.results) > 0
      applied++
      persist(s)
    }
    for (const job of s.photos.slice()) {
      try {
        const data = await new File(job.uri).base64()
        if (s !== state) return true
        await api(`/api/field/visits/${job.visit_id}/photos`, { method: 'POST', body: { data, taken_at: job.taken_at, op_id: job.op_id } })
        if (s !== state) return true
        s.photos = s.photos.filter(p => p.op_id !== job.op_id)
        try { new File(job.uri).delete() } catch { /* already gone */ }
        const v = s.pack?.visits.find(x => x.id === job.visit_id)
        if (v) v.photos = [...v.photos, { path: job.op_id, taken_at: job.taken_at }]
        applied++
      } catch (e) {
        if (s !== state) return true
        if (e instanceof ApiError && e.status === 0) throw e
        job.tries++
        if (e instanceof ApiError && photoRefused(e.status)) {
          s.photos = s.photos.filter(p => p.op_id !== job.op_id)
          s.messages.push(`refused:${e.message}`)
        }
      }
    }
    s.lastSync = new Date().toISOString()
    return true
  } catch {
    return false
  } finally {
    s.syncing = false
    if (s === state) { persist(s); emit() }
  }
}

export function takeMessages(): string[] { const m = state.messages; state.messages = []; return m }
