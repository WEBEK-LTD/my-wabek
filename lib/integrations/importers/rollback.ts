// Rollback of one import batch (#130) — the pure decision part. A batch can be
// undone for ROLLBACK_DAYS: contacts it created are deleted, contacts it
// changed get their earlier name / email / tags / variables back, notes it
// added are deleted. A created contact edited after the import (updated_at later
// than the batch end + a grace minute) is left alone and reported as "kept"; the
// database also keeps those with messages, notes, deals … (crm_contacts_in_use).
// On a changed contact only what the import wrote is taken back, and only where
// nobody changed it since: a tag a chatbot added later stays.
export const ROLLBACK_DAYS = 30
const GRACE_MS = 2 * 60 * 1000
/** A request ends after 26 seconds: an import that still says "running" by then was cut off. */
const CUT_OFF_MS = 5 * 60 * 1000

export interface RollbackItem { contact_id: string | null; note_id: string | null; action: 'created' | 'updated' | 'note'; before: unknown }
export interface ContactFields { name: string | null; email: string | null; tags: string[]; variables: Record<string, unknown> }
export interface ContactState extends Partial<{ [K in keyof ContactFields]: ContactFields[K] | null }> { id: string; updated_at: string | null }
/** contact_import_items.before of a changed contact: its earlier values, and in `set` what the import wrote (missing on older batches). */
type Before = Partial<ContactFields> & { set?: Partial<ContactFields> }

/** contact_import_items.before of a note: the notes of an earlier import of the same chat it took the place of (`item`: their item). */
export interface NoteBefore { replaced?: Array<{ item: string; body: string; created_at: string; author_id: string | null }> }

export interface RollbackPlan {
  deleteContacts: string[]
  restore: Array<{ id: string; patch: Partial<ContactFields> }>
  deleteNotes: string[]
  kept: number
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

function restorePatch(before: Before, set: Partial<ContactFields>, now: ContactState): Partial<ContactFields> | null {
  const patch: Partial<ContactFields> = {}
  if ('name' in set && same(now.name, set.name)) patch.name = before.name ?? null
  if ('email' in set && same(now.email, set.email)) patch.email = before.email ?? null
  if (set.tags) {
    const had = new Set(before.tags || [])
    const added = new Set(set.tags.filter(t => !had.has(t)))
    const tags = (now.tags || []).filter(t => !added.has(t))
    if (tags.length !== (now.tags || []).length) patch.tags = tags
  }
  if (set.variables) {
    const old = before.variables || {}
    const vars = { ...(now.variables || {}) }
    const mine = Object.entries(set.variables).filter(([k, v]) => !same(v, old[k]) && same(vars[k], v))
    for (const [k] of mine) if (k in old) vars[k] = old[k]; else delete vars[k]
    if (mine.length) patch.variables = vars
  }
  return Object.keys(patch).length ? patch : null
}

interface JobState {
  status: string; dry_run?: boolean | null; created_at?: string | null; finished_at: string | null; rolled_back_at?: string | null
  created_count?: number | null; updated_count?: number | null; notes_count?: number | null
}

/** When the import wrote its last row; null while it may still be writing. */
export function batchEnd(job: Pick<JobState, 'finished_at' | 'created_at'>, now = Date.now()): string | null {
  if (job.finished_at) return job.finished_at
  const cut = job.created_at ? Date.parse(job.created_at) + CUT_OFF_MS : NaN
  return cut < now ? new Date(cut).toISOString() : null
}

export function rollbackAllowed(job: JobState, now = Date.now()): { ok: boolean; reason?: 'not_finished' | 'dry_run' | 'already' | 'expired' } {
  if (job.rolled_back_at || job.status === 'rolled_back') return { ok: false, reason: 'already' }
  if (job.dry_run) return { ok: false, reason: 'dry_run' }
  // An import that failed half way has saved some rows: those can be taken back. One that was cut off could not say how many.
  const wrote = job.status !== 'failed' || !!(job.created_count || job.updated_count || job.notes_count)
  const end = batchEnd(job, now)
  if (!wrote || !end) return { ok: false, reason: 'not_finished' }
  if (now - Date.parse(end) > ROLLBACK_DAYS * 86400000) return { ok: false, reason: 'expired' }
  return { ok: true }
}

export function planRollback(items: RollbackItem[], contacts: ContactState[], finishedAt: string): RollbackPlan {
  const cutoff = Date.parse(finishedAt) + GRACE_MS
  const state = new Map(contacts.map(c => [c.id, c]))
  const plan: RollbackPlan = { deleteContacts: [], restore: [], deleteNotes: [], kept: 0 }
  const touched = (id: string) => {
    const c = state.get(id)
    return !!c?.updated_at && Date.parse(c.updated_at) > cutoff
  }
  for (const it of items) {
    if (it.action === 'note') { if (it.note_id) plan.deleteNotes.push(it.note_id); continue }
    if (!it.contact_id || !state.has(it.contact_id)) continue // already deleted
    const b = (it.before || {}) as Before
    if (it.action === 'updated' && b.set) {
      const patch = restorePatch(b, b.set, state.get(it.contact_id)!)
      if (patch) plan.restore.push({ id: it.contact_id, patch })
      else plan.kept++
      continue
    }
    if (touched(it.contact_id)) { plan.kept++; continue }
    if (it.action === 'created') plan.deleteContacts.push(it.contact_id)
    else {
      plan.restore.push({ id: it.contact_id, patch: { name: b.name ?? null, email: b.email ?? null, tags: Array.isArray(b.tags) ? b.tags : [], variables: b.variables && typeof b.variables === 'object' ? b.variables : {} } })
    }
  }
  // A note on a contact that is being deleted goes with it (cascade) — no double work.
  plan.deleteContacts = Array.from(new Set(plan.deleteContacts))
  return plan
}
