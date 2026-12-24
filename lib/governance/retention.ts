// Retention policies (#102): auto-delete messages / customer files / audit
// events older than N days, per account. Never on by default: a policy only
// runs after the owner previewed it and confirmed by typing DELETE.
// Server-side only.
import { supabaseAdmin } from '../supabase'
import { isMissingDbObject } from '../db-compat'
import { CRM_BUCKET } from '../crm-support/crm-storage'
import { govPlanOf } from './audit'

export const RETENTION_TARGETS = ['messages', 'files', 'audit'] as const
export type RetentionTarget = (typeof RETENTION_TARGETS)[number]
export const MIN_RETENTION_DAYS = 7
export const MAX_RETENTION_DAYS = 3650

const TARGET: Record<RetentionTarget, { table: string; date: string }> = {
  messages: { table: 'messages', date: 'created_at' },
  files: { table: 'contact_files', date: 'created_at' },
  audit: { table: 'audit_events', date: 'created_at' },
}

export const isRetentionTarget = (v: unknown): v is RetentionTarget => typeof v === 'string' && (RETENTION_TARGETS as readonly string[]).includes(v)

export function validDays(v: unknown): number | null {
  const n = typeof v === 'number' ? v : parseInt(String(v ?? ''), 10)
  return Number.isInteger(n) && n >= MIN_RETENTION_DAYS && n <= MAX_RETENTION_DAYS ? n : null
}

export const cutoffFor = (days: number, now = new Date()) => new Date(now.getTime() - days * 86400_000).toISOString()

/** How many rows a policy would delete right now (and the oldest date). */
export async function previewRetention(ownerId: string, target: RetentionTarget, days: number, now = new Date()): Promise<{ count: number; cutoff: string; oldest: string | null }> {
  const t = TARGET[target]
  const cutoff = cutoffFor(days, now)
  const db = supabaseAdmin()
  const [{ count, error }, { data: oldest }] = await Promise.all([
    db.from(t.table).select('id', { count: 'exact', head: true }).eq('user_id', ownerId).lt(t.date, cutoff),
    db.from(t.table).select(t.date).eq('user_id', ownerId).order(t.date, { ascending: true }).limit(1),
  ])
  if (error) throw error
  const first = (oldest?.[0] as Record<string, string> | undefined)?.[t.date] || null
  return { count: count || 0, cutoff, oldest: first }
}

/** Deletes up to `max` expired rows of one policy. Returns how many were deleted. */
export async function applyRetention(ownerId: string, target: RetentionTarget, days: number, opts: { max?: number; now?: Date } = {}): Promise<number> {
  const t = TARGET[target]
  const cutoff = cutoffFor(days, opts.now)
  const db = supabaseAdmin()
  const max = opts.max ?? 5000
  let deleted = 0
  while (deleted < max) {
    const cols = target === 'files' ? 'id, storage_path' : 'id'
    const { data, error } = await db.from(t.table).select(cols).eq('user_id', ownerId).lt(t.date, cutoff).limit(Math.min(500, max - deleted))
    if (error) throw error
    const rows = (data || []) as unknown as { id: string; storage_path?: string | null }[]
    if (!rows.length) break
    if (target === 'files') {
      const paths = rows.map(r => r.storage_path).filter((p): p is string => !!p)
      if (paths.length) await db.storage.from(CRM_BUCKET).remove(paths)
    }
    const { error: dErr } = await db.from(t.table).delete().eq('user_id', ownerId).in('id', rows.map(r => r.id))
    if (dErr) throw dErr
    deleted += rows.length
    if (rows.length < 500) break
  }
  return deleted
}

/**
 * Cron: runs enabled, confirmed policies (each at most once a day once caught
 * up; a large backlog is worked off a slice per hourly run). The policy looked at
 * longest ago goes first, so none waits behind those that are skipped or fail.
 */
export async function runRetention(now = new Date(), maxPolicies = 5, maxRowsPerPolicy = 2000): Promise<{ policies: number; deleted: number }> {
  const db = supabaseAdmin()
  const dayAgo = new Date(now.getTime() - 23 * 3600_000).toISOString()
  const { data, error } = await db.from('retention_policies').select('id, user_id, target, days')
    .eq('enabled', true).not('confirmed_at', 'is', null).or(`last_run_at.is.null,last_run_at.lt.${dayAgo}`)
    .order('last_tried_at', { ascending: true, nullsFirst: true }).limit(100)
  if (error) { if (isMissingDbObject(error)) return { policies: 0, deleted: 0 }; throw error }
  let deleted = 0, policies = 0
  for (const p of (data || []) as { id: string; user_id: string; target: RetentionTarget; days: number }[]) {
    if (policies >= maxPolicies) break
    await db.from('retention_policies').update({ last_tried_at: now.toISOString() }).eq('id', p.id)
    if (!isRetentionTarget(p.target) || !validDays(p.days)) continue
    // Plan no longer includes it → the policy pauses (nothing is deleted).
    if (!(await govPlanOf(p.user_id)).allow_retention_policies) continue
    policies++
    try {
      const n = await applyRetention(p.user_id, p.target, p.days, { now, max: maxRowsPerPolicy })
      deleted += n
      // More left (a large backlog) → no last_run_at, so the next hourly run continues.
      await db.from('retention_policies').update(n < maxRowsPerPolicy ? { last_run_at: now.toISOString(), last_deleted: n } : { last_deleted: n }).eq('id', p.id)
    } catch (e) {
      console.error('[retention] policy failed:', p.id, e instanceof Error ? e.message : e)
    }
  }
  return { policies, deleted }
}
