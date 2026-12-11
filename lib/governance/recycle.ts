// Recycle bin (#102): restore a deleted deal / contact / task / ticket from
// the snapshot taken right before it was deleted (lib/governance/audit.ts
// governDelete). Snapshots expire after the account's recycle_bin_days.
// Server-side only.
import { supabaseAdmin } from '../supabase'
import { isMissingDbObject } from '../db-compat'
import { BIN_TABLES, type BinEntity } from './audit'

// References that may point at something deleted since; cleared on a retry.
const OPTIONAL_REFS = ['contact_id', 'conversation_id', 'owner_member_id', 'owner_id', 'assignee_id', 'category_id', 'instance_id', 'deal_id', 'created_by', 'completed_by']

export class RestoreError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message) }
}

export interface BinItem {
  id: string; entity_type: BinEntity; entity_id: string; label: string | null
  deleted_by: string | null; deleted_at: string; expires_at: string; restored_at: string | null
}

export async function listBin(ownerId: string, opts: { entity?: BinEntity | null; limit?: number } = {}): Promise<BinItem[]> {
  let q = supabaseAdmin().from('recycle_bin').select('id, entity_type, entity_id, label, deleted_by, deleted_at, expires_at, restored_at')
    .eq('user_id', ownerId).is('restored_at', null).gt('expires_at', new Date().toISOString())
    .order('deleted_at', { ascending: false }).limit(Math.min(opts.limit || 200, 500))
  if (opts.entity) q = q.eq('entity_type', opts.entity)
  const { data, error } = await q
  if (error) throw error
  return (data || []) as BinItem[]
}

async function insertRow(table: string, row: Record<string, unknown>): Promise<{ code?: string; message?: string } | null> {
  const { error } = await supabaseAdmin().from(table).insert(row)
  return error
}

/** Puts a deleted record back (with its timeline). Throws RestoreError. */
export async function restoreItem(ownerId: string, id: string, by: string): Promise<{ entity_type: BinEntity; entity_id: string }> {
  const db = supabaseAdmin()
  const { data, error } = await db.from('recycle_bin').select('*').eq('user_id', ownerId).eq('id', id).maybeSingle()
  if (error) throw error
  const item = data as (BinItem & { data: Record<string, unknown>; children: Record<string, Record<string, unknown>[]> | null }) | null
  if (!item || item.restored_at) throw new RestoreError(404, 'not_found', 'Not found')
  if (new Date(item.expires_at) < new Date()) throw new RestoreError(410, 'expired', 'This item has expired')
  const cfg = BIN_TABLES[item.entity_type]
  if (!cfg) throw new RestoreError(400, 'invalid', 'Unknown record type')
  const row = { ...item.data, user_id: ownerId }

  let err = await insertRow(cfg.table, row)
  if (err?.code === '23503') {
    const relaxed: Record<string, unknown> = { ...row }
    for (const k of OPTIONAL_REFS) if (k in relaxed) relaxed[k] = null
    err = await insertRow(cfg.table, relaxed)
  }
  if (err) {
    if (err.code === '23505') throw new RestoreError(409, 'restore_conflict', 'A record with the same id or phone number already exists')
    if (err.code === '23503' || err.code === '23502') throw new RestoreError(409, 'restore_conflict', 'Something this record depends on no longer exists')
    throw new RestoreError(500, 'restore_failed', err.message || 'Restore failed')
  }
  for (const [table, rows] of Object.entries(item.children || {})) {
    if (!Array.isArray(rows) || !rows.length) continue
    const { error: cErr } = await db.from(table).insert(rows.map(r => ({ ...r, user_id: ownerId })))
    if (cErr && !isMissingDbObject(cErr)) console.error(`[recycle-bin] children ${table}:`, cErr.message)
  }
  await db.from('recycle_bin').update({ restored_at: new Date().toISOString(), restored_by: by }).eq('id', id)
  return { entity_type: item.entity_type, entity_id: item.entity_id }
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
