// Rollback of one import batch (#130) — the pure decision part. A batch can be
// undone for ROLLBACK_DAYS: contacts it created are deleted, contacts it
// changed get their earlier name / email / tags / variables back, notes it
// added are deleted. A contact edited after the import (updated_at later than
// the batch end + a grace minute) is left alone and reported as "kept".
export const ROLLBACK_DAYS = 30
const GRACE_MS = 2 * 60 * 1000

export interface RollbackItem { contact_id: string | null; note_id: string | null; action: 'created' | 'updated' | 'note'; before: unknown }
export interface ContactState { id: string; updated_at: string | null }

export interface RollbackPlan {
  deleteContacts: string[]
  restore: Array<{ id: string; patch: { name: string | null; email: string | null; tags: string[]; variables: Record<string, unknown> } }>
  deleteNotes: string[]
  kept: number
}

export function rollbackAllowed(job: { status: string; dry_run?: boolean | null; finished_at: string | null; rolled_back_at?: string | null }, now = Date.now()): { ok: boolean; reason?: 'not_finished' | 'dry_run' | 'already' | 'expired' } {
  if (job.rolled_back_at || job.status === 'rolled_back') return { ok: false, reason: 'already' }
  if (job.dry_run) return { ok: false, reason: 'dry_run' }
  if (job.status !== 'done' || !job.finished_at) return { ok: false, reason: 'not_finished' }
  if (now - Date.parse(job.finished_at) > ROLLBACK_DAYS * 86400000) return { ok: false, reason: 'expired' }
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
    if (touched(it.contact_id)) { plan.kept++; continue }
    if (it.action === 'created') plan.deleteContacts.push(it.contact_id)
    else {
      const b = (it.before || {}) as { name?: string | null; email?: string | null; tags?: string[]; variables?: Record<string, unknown> }
      plan.restore.push({ id: it.contact_id, patch: { name: b.name ?? null, email: b.email ?? null, tags: Array.isArray(b.tags) ? b.tags : [], variables: b.variables && typeof b.variables === 'object' ? b.variables : {} } })
    }
  }
  // A note on a contact that is being deleted goes with it (cascade) — no double work.
  plan.deleteContacts = Array.from(new Set(plan.deleteContacts))
  return plan
}
