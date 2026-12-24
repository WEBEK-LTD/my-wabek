// Recycle bin (#102): restore a deleted deal / contact / task / ticket from
// the snapshot taken right before it was deleted (lib/governance/audit.ts
// governDelete). Snapshots expire after the account's recycle_bin_days.
// Server-side only.
import { supabaseAdmin } from '../supabase'
import { isMissingDbObject } from '../db-compat'
import type { BinEntity } from './audit'

export class RestoreError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message) }
}

export interface BinItem {
  id: string; entity_type: BinEntity; entity_id: string; label: string | null
  deleted_by: string | null; deleted_at: string; expires_at: string; restored_at: string | null
}

const BIN_PAGE = 200

export async function listBin(ownerId: string, opts: { entity?: BinEntity | null; page?: number } = {}): Promise<{ items: BinItem[]; total: number; page: number; limit: number }> {
  const now = new Date().toISOString()
  const rows = (cols: string, count?: { count: 'exact'; head: true }) => {
    const q = supabaseAdmin().from('recycle_bin').select(cols, count).eq('user_id', ownerId).is('restored_at', null).gt('expires_at', now)
    return opts.entity ? q.eq('entity_type', opts.entity) : q
  }
  const { count, error: countError } = await rows('id', { count: 'exact', head: true })
  if (countError) throw countError
  const total = count || 0
  // Restoring empties the last page, so a page past the end shows the last one.
  const page = Math.min(Math.max(1, opts.page || 1), Math.max(1, Math.ceil(total / BIN_PAGE)))
  const { data, error } = await rows('id, entity_type, entity_id, label, deleted_by, deleted_at, expires_at, restored_at')
    .order('deleted_at', { ascending: false }).order('id').range((page - 1) * BIN_PAGE, page * BIN_PAGE - 1)
  if (error) throw error
  return { items: (data || []) as unknown as BinItem[], total, page, limit: BIN_PAGE }
}

/**
 * Puts a deleted record back as it was, with its chats, timeline, notes and
 * links, in one transaction (migrations 448, 573): nothing starts for it as if
 * it were new. moved_to is set when a deal's own stage no longer exists;
 * complete is false for a copy from before 573 that holds the record alone.
 * Throws RestoreError.
 */
export async function restoreItem(ownerId: string, id: string, by: string): Promise<{ entity_type: BinEntity; entity_id: string; moved_to: { pipeline: string; stage: string } | null; complete: boolean }> {
  const { data, error } = await supabaseAdmin().rpc('governance_restore_item', { p_user: ownerId, p_item: id, p_by: by })
  if (error) {
    if (error.code === '23505') throw new RestoreError(409, 'restore_conflict', 'A record with the same id or phone number already exists')
    if (error.code === '23503' || error.code === '23502') throw new RestoreError(409, 'restore_conflict', 'Something this record depends on no longer exists')
    if (isMissingDbObject(error)) throw error
    throw new RestoreError(500, 'restore_failed', error.message || 'Restore failed')
  }
  const r = data as { error?: string; entity_type: BinEntity; entity_id: string; moved_to: { pipeline: string; stage: string } | null; complete?: boolean }
  if (r.error === 'not_found') throw new RestoreError(404, 'not_found', 'Not found')
  if (r.error === 'expired') throw new RestoreError(410, 'expired', 'This item has expired')
  if (r.error) throw new RestoreError(409, 'restore_conflict', 'Something this record depends on no longer exists')
  return { entity_type: r.entity_type, entity_id: r.entity_id, moved_to: r.moved_to, complete: r.complete !== false }
}

export async function purgeItem(ownerId: string, id: string): Promise<boolean> {
  const { data, error } = await supabaseAdmin().from('recycle_bin').delete().eq('user_id', ownerId).eq('id', id).select('id')
  if (error) throw error
  return !!data?.length
}

/** Cron: drops expired snapshots and restored items older than a week. */
export async function purgeExpiredBin(now = new Date()): Promise<number> {
  const db = supabaseAdmin()
  const week = new Date(now.getTime() - 7 * 86400_000).toISOString()
  const { data, error } = await db.from('recycle_bin').delete()
    .or(`expires_at.lt.${now.toISOString()},restored_at.lt.${week}`).select('id')
  if (error) { if (isMissingDbObject(error)) return 0; throw error }
  return (data || []).length
}
