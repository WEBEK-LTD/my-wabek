// Types + helpers of the Zapier / Make / Google Sheets page.
import messages from '@/locales/dashboard/channels/zapier'

export type M = typeof messages.en
export type Key = keyof M

export interface RestHook {
  id: string; event: string; source: 'zapier' | 'make' | 'rest_hook'; label: string | null; is_active: boolean
  last_triggered_at: string | null; trigger_count: number; last_status: number | null; last_error: string | null
  failure_count: number; created_at: string; target_host: string
  /** Paused subscriptions: events that wait for Resume. */
  waiting?: number
}
export interface Overview {
  plan: { zapier: boolean; sheets: boolean; max_sheets_syncs: number }
  base_url: string
  hooks: RestHook[]
  triggers: { key: string; requires: string | null }[]
  actions: { key: string; method: string; path: string; scope: string }[]
}
export interface Connection { id: string; kind: 'oauth' | 'service_account'; email: string | null; last_error: string | null; created_at: string }
export interface Job {
  id: string; connection_id: string; name: string; dataset: 'contacts' | 'deals' | 'orders'; spreadsheet_id: string; sheet_name: string
  schedule: 'hourly' | 'daily'; is_active: boolean; last_run_at: string | null; next_run_at: string | null
  last_status: 'ok' | 'error' | 'running' | null; last_error: string | null; last_rows: number | null; created_at: string
}
/** A sync writes at most this many rows: the newest ones (lib/automation-hooks/sheets-core.ts). */
export const SHEET_ROWS = 20000
/** A run that was cut off keeps its "running" for half an hour, then it may start again. */
export const isRunning = (j: Job) => j.last_status === 'running' && !!j.last_run_at && Date.now() - Date.parse(j.last_run_at) < 30 * 60_000

export interface SheetsData { connections: Connection[]; jobs: Job[]; oauth_available: boolean; max_jobs: number }

/** locale key of a trigger / action (dots → underscores). */
export const trKey = (k: string) => `tr_${k.replace(/\./g, '_')}` as Key
export const trDescKey = (k: string) => `tr_${k.replace(/\./g, '_')}_d` as Key

const KNOWN = new Set([
  'sheet_forbidden', 'sheet_not_found', 'google_access_revoked', 'google_not_configured', 'credentials_unreadable',
  'plan', 'limit', 'failed', 'invalid_key', 'key_rejected', 'plan_limit',
])

/** Error code → locale key (unknown → err_generic). */
export function errKey(code: unknown): Key {
  const c = String(code || '')
  if (c === 'invalid_input') return 'err_input'
  return (KNOWN.has(c) ? `err_${c}` : 'err_generic') as Key
}

export function apiCode(e: unknown): { code?: string; field?: string; status?: number } {
  const r = (e as { response?: { status?: number; data?: { code?: string; field?: string } } })?.response
  return { code: r?.data?.code, field: r?.data?.field, status: r?.status }
}

export const sheetUrl = (id: string) => `https://docs.google.com/spreadsheets/d/${id}/edit`
