// Account backups (#102): a .zip of the account's CRM data (JSON or CSV per
// table) stored in the private crm-files bucket under <owner>/backups/, made
// on demand or on a schedule, downloadable through short-lived signed URLs.
// Server-side only.
import { supabaseAdmin } from '../supabase'
import { isMissingDbObject } from '../db-compat'
import { uploadCrmFile, signedCrmUrl, CRM_BUCKET } from '../crm-support/crm-storage'
import { buildZip } from './zip'
import { toCsv } from './audit-logic'
import { govPlanOf } from './audit'

/** Tables in a backup (owner column = user_id). Secrets-holding tables are left out. */
export const BACKUP_TABLES = [
  'contacts', 'crm_pipelines', 'crm_stages', 'crm_deals', 'crm_deal_activities', 'crm_tasks', 'crm_notes',
  'crm_field_definitions', 'crm_lifecycle_history', 'helpdesk_categories', 'helpdesk_tickets', 'helpdesk_ticket_events',
  'commerce_products', 'commerce_orders', 'commerce_order_items', 'appointment_services', 'appointments',
  'quick_replies', 'consent_records', 'messages',
] as const

const PAGE = 1000
const MAX_ROWS_PER_TABLE = 20000
const SECRET_KEY = /(token|secret|password|hash|api_key)/i

function clean(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(row)) if (!SECRET_KEY.test(k)) out[k] = v
  return out
}

export function nextBackupAt(schedule: 'daily' | 'weekly', from = new Date()): string {
  const d = new Date(from)
  d.setUTCHours(2, 0, 0, 0) // 02:00 UTC, a quiet hour
  if (d <= from) d.setUTCDate(d.getUTCDate() + 1)
  if (schedule === 'weekly') d.setUTCDate(d.getUTCDate() + 6)
  return d.toISOString()
}

async function collect(ownerId: string, deadline: number): Promise<{ data: Record<string, Record<string, unknown>[]>; counts: Record<string, number>; partial: string[] }> {
  const db = supabaseAdmin()
  const data: Record<string, Record<string, unknown>[]> = {}
  const counts: Record<string, number> = {}
  const partial: string[] = []
  for (const table of BACKUP_TABLES) {
    const rows: Record<string, unknown>[] = []
    let missing = false
    for (let from = 0; from < MAX_ROWS_PER_TABLE; from += PAGE) {
      if (Date.now() > deadline) { partial.push(table); break }
      const { data: page, error } = await db.from(table).select('*').eq('user_id', ownerId)
        .order('id').range(from, from + PAGE - 1)
      if (error) {
        if (isMissingDbObject(error)) missing = true
        else { console.error(`[backup] ${table}:`, error.message); partial.push(table) }
        break
      }
      rows.push(...((page || []) as Record<string, unknown>[]).map(clean))
      if (!page || page.length < PAGE) break
      if (from + PAGE >= MAX_ROWS_PER_TABLE) partial.push(table)
    }
    if (missing) continue
    data[table] = rows
    counts[table] = rows.length
  }
  return { data, counts, partial }
}

export function backupZip(data: Record<string, Record<string, unknown>[]>, format: 'json' | 'csv', meta: Record<string, unknown>): Buffer {
  const entries = [{ name: 'backup.json', data: JSON.stringify(meta, null, 2) }]
  for (const [table, rows] of Object.entries(data)) {
    if (format === 'csv') {
      const cols = [...new Set(rows.flatMap(r => Object.keys(r)))]
      entries.push({ name: `${table}.csv`, data: toCsv(rows, cols) })
    } else {
      entries.push({ name: `${table}.json`, data: JSON.stringify(rows) })
    }
  }
  return buildZip(entries)
}

export interface BackupRow {
  id: string; status: 'running' | 'ready' | 'failed'; trigger: 'manual' | 'scheduled'; format: 'json' | 'csv'
  path: string | null; size_bytes: number | null; counts: Record<string, unknown> | null; error: string | null
  created_by: string | null; created_at: string; finished_at: string | null
}

/** A backup takes seconds: one still "running" after this long was cut off and will not finish. */
export const BACKUP_STUCK_MS = 10 * 60_000

export const settledBackup = <B extends { status: string; created_at: string }>(b: B): B =>
  b.status === 'running' && Date.now() - Date.parse(b.created_at) > BACKUP_STUCK_MS ? { ...b, status: 'failed' } : b

/** Makes one backup now. Throws on DB errors creating the row; later failures mark the row failed. */
export async function runBackup(ownerId: string, opts: { trigger: 'manual' | 'scheduled'; format?: 'json' | 'csv'; by?: string | null; budgetMs?: number }): Promise<BackupRow> {
  const db = supabaseAdmin()
  const format = opts.format === 'csv' ? 'csv' : 'json'
  const { data: row, error } = await db.from('account_backups')
    .insert({ user_id: ownerId, trigger: opts.trigger, format, created_by: opts.by || null }).select('*').single()
  if (error) throw error
  const started = new Date()
  try {
    const { data, counts, partial } = await collect(ownerId, Date.now() + (opts.budgetMs ?? 15_000))
    const zip = backupZip(data, format, { account: ownerId, created_at: started.toISOString(), format, counts, partial, tables: Object.keys(data) })
    const stamp = started.toISOString().replace(/[:.]/g, '-').slice(0, 19)
    const path = `${ownerId}/backups/backup-${stamp}-${String(row.id).slice(0, 8)}.zip`
    if (!(await uploadCrmFile(path, zip, 'application/zip'))) throw new Error('upload failed')
    const { data: done, error: doneErr } = await db.from('account_backups').update({
      status: 'ready', path, size_bytes: zip.length, counts: { ...counts, ...(partial.length ? { _partial: partial } : {}) }, finished_at: new Date().toISOString(),
    }).eq('id', row.id).select('*').single()
    if (doneErr) throw doneErr
    await pruneBackups(ownerId)
    return (done || row) as BackupRow
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    await db.from('account_backups').update({ status: 'failed', error: msg.slice(0, 300), finished_at: new Date().toISOString() }).eq('id', row.id)
    return { ...(row as BackupRow), status: 'failed', error: msg }
  }
}

/** Keeps the newest `backup_keep` ready backups; older files and rows are removed. */
export async function pruneBackups(ownerId: string): Promise<number> {
  const db = supabaseAdmin()
  const { data: s } = await db.from('governance_settings').select('backup_keep').eq('user_id', ownerId).maybeSingle()
  const keep = Math.max(1, Math.min(30, Number((s as { backup_keep?: number } | null)?.backup_keep) || 4))
  const { data } = await db.from('account_backups').select('id, path').eq('user_id', ownerId).eq('status', 'ready')
    .order('created_at', { ascending: false }).range(keep, keep + 100)
  const old = (data || []) as { id: string; path: string | null }[]
  if (!old.length) return 0
  const paths = old.map(o => o.path).filter((p): p is string => !!p)
  if (paths.length) await db.storage.from(CRM_BUCKET).remove(paths)
  await db.from('account_backups').delete().in('id', old.map(o => o.id)).eq('user_id', ownerId)
  return old.length
}

export async function backupDownloadUrl(ownerId: string, id: string): Promise<string | null> {
  const { data } = await supabaseAdmin().from('account_backups').select('path, created_at, status').eq('user_id', ownerId).eq('id', id).maybeSingle()
  const b = data as { path: string | null; created_at: string; status: string } | null
  if (!b?.path || b.status !== 'ready') return null
  return signedCrmUrl(b.path, 300, `wabek-backup-${b.created_at.slice(0, 10)}.zip`)
}

export async function deleteBackup(ownerId: string, id: string): Promise<boolean> {
  const db = supabaseAdmin()
  const { data } = await db.from('account_backups').select('path').eq('user_id', ownerId).eq('id', id).maybeSingle()
  if (!data) return false
  const path = (data as { path: string | null }).path
  if (path) await db.storage.from(CRM_BUCKET).remove([path])
  await db.from('account_backups').delete().eq('user_id', ownerId).eq('id', id)
  return true
}

/** Cron: due scheduled backups (a few accounts per run). */
export async function runScheduledBackups(now = new Date(), maxAccounts = 2): Promise<{ ran: number; failed: number }> {
  const db = supabaseAdmin()
  const { data, error } = await db.from('governance_settings').select('user_id, backup_schedule, backup_next_at')
    .neq('backup_schedule', 'off').or(`backup_next_at.is.null,backup_next_at.lte.${now.toISOString()}`).limit(maxAccounts)
  if (error) { if (isMissingDbObject(error)) return { ran: 0, failed: 0 }; throw error }
  let ran = 0, failed = 0
  for (const s of (data || []) as { user_id: string; backup_schedule: 'daily' | 'weekly' }[]) {
    // Claim the slot first so a slow run is not started twice.
    await db.from('governance_settings').update({ backup_next_at: nextBackupAt(s.backup_schedule, now) }).eq('user_id', s.user_id)
    if (!(await govPlanOf(s.user_id)).allow_backups) continue
    const r = await runBackup(s.user_id, { trigger: 'scheduled', budgetMs: 8_000 })
    if (r.status === 'ready') ran++; else failed++
  }
  return { ran, failed }
}
