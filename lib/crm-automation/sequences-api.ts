// Shared by the dashboard and public sequence APIs: save steps, stats, list rows.
import type { StepInput } from './logic'
import { check, type DB } from './server'

/**
 * Replace a sequence's steps (kept steps keep their id, so their stats stay).
 * The people inside go on after the last step they received, or, when that one
 * was removed, with the first kept step behind it (migration 555).
 */
export async function saveSteps(db: DB, ownerId: string, sequenceId: string, steps: StepInput[]): Promise<void> {
  check(await db.rpc('crm_sequence_save_steps', {
    p_user: ownerId, p_sequence: sequenceId,
    p_steps: steps.map(s => ({ id: s.id || null, delay_minutes: s.delay_minutes, kind: s.kind, config: s.config })),
  }))
}

export async function enrollmentCounts(db: DB, ownerId: string): Promise<Map<string, Record<string, number>>> {
  const { data, error } = await db.rpc('crm_sequence_enrollment_counts', { p_owner: ownerId })
  if (error) throw error
  const m = new Map<string, Record<string, number>>()
  for (const r of (data || []) as { sequence_id: string; status: string; n: number }[]) {
    const x = m.get(r.sequence_id) || {}
    x[r.status] = Number(r.n) || 0
    m.set(r.sequence_id, x)
  }
  return m
}

export async function stepStats(db: DB, ownerId: string, sequenceId: string): Promise<Record<string, Record<string, number>>> {
  const { data, error } = await db.rpc('crm_sequence_step_stats', { p_owner: ownerId, p_sequence: sequenceId })
  if (error) throw error
  const out: Record<string, Record<string, number>> = {}
  for (const r of (data || []) as { step_id: string; status: string; n: number }[]) {
    out[r.step_id] = { ...(out[r.step_id] || {}), [r.status]: Number(r.n) || 0 }
  }
  return out
}

/** Public shape of an enrollment (API + dashboard). */
export function enrollmentOut(e: Record<string, unknown>) {
  return {
    id: e.id, sequence_id: e.sequence_id, contact_id: e.contact_id, deal_id: e.deal_id ?? null, status: e.status,
    next_step: e.next_step, next_run_at: e.next_run_at ?? null, stop_reason: e.stop_reason ?? null,
    enrolled_by: e.enrolled_by, enrolled_at: e.enrolled_at, finished_at: e.finished_at ?? null,
  }
}
