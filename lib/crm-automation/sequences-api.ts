// Shared by the dashboard and public sequence APIs: save steps, stats, list rows.
import type { StepInput } from './logic'
import { check, peopleIds, type DB } from './server'

/** Replace a sequence's steps (keeps ids of steps that are kept, so their stats stay). */
export async function saveSteps(db: DB, ownerId: string, sequenceId: string, steps: StepInput[]): Promise<void> {
  const existing = (check(await db.from('crm_sequence_steps').select('id').eq('sequence_id', sequenceId).eq('user_id', ownerId)) || []) as { id: string }[]
  const keep = new Set(steps.map(s => s.id).filter(Boolean) as string[])
  const removed = existing.filter(e => !keep.has(e.id)).map(e => e.id)
  if (removed.length) check(await db.from('crm_sequence_steps').delete().in('id', removed).eq('user_id', ownerId))
  const known = new Set(existing.map(e => e.id))
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i]
    const row = { position: i, delay_minutes: s.delay_minutes, kind: s.kind, config: s.config, updated_at: new Date().toISOString() }
    if (s.id && known.has(s.id)) check(await db.from('crm_sequence_steps').update(row).eq('id', s.id).eq('user_id', ownerId))
    else check(await db.from('crm_sequence_steps').insert({ ...row, user_id: ownerId, sequence_id: sequenceId }))
  }
}

/** Task assignees in steps must be people of the account. */
export async function stepRefsOk(db: DB, ownerId: string, steps: StepInput[]): Promise<boolean> {
  const ids = steps.map(s => s.config.assignee).filter(v => typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v)) as string[]
  if (!ids.length) return true
  const people = new Set(await peopleIds(db, ownerId))
  return ids.every(id => people.has(id))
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
