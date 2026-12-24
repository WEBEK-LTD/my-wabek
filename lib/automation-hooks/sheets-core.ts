// Google Sheets sync — pure helpers (unit-tested): spreadsheet id parsing, A1
// ranges, row building with formula-injection escaping, schedule math, and the
// service-account JWT. No server imports.
import { createSign } from 'crypto'

export const DATASETS = ['contacts', 'deals', 'orders'] as const
export type Dataset = (typeof DATASETS)[number]
export const SCHEDULES = ['hourly', 'daily'] as const
export type Schedule = (typeof SCHEDULES)[number]
export const MAX_ROWS = 20000

export const isDataset = (v: unknown): v is Dataset => (DATASETS as readonly string[]).includes(String(v))
export const isSchedule = (v: unknown): v is Schedule => (SCHEDULES as readonly string[]).includes(String(v))

/** Spreadsheet id from a pasted URL (…/spreadsheets/d/<id>/edit…) or a bare id. */
export function parseSpreadsheetId(v: unknown): string | null {
  const s = String(v ?? '').trim()
  const m = s.match(/\/spreadsheets\/d\/([A-Za-z0-9_-]{20,128})/)
  const id = m ? m[1] : s
  return /^[A-Za-z0-9_-]{20,128}$/.test(id) ? id : null
}

/** Tab names: no characters Sheets refuses in a title; 1–100 chars. */
export function cleanSheetName(v: unknown): string | null {
  const s = String(v ?? '').replace(/[\r\n\t]+/g, ' ').replace(/[[\]*?/\\:]/g, '').trim().slice(0, 100)
  return s || null
}

/** 1 → A, 26 → Z, 27 → AA, 703 → AAA. */
export function columnLetter(n: number): string {
  if (!Number.isInteger(n) || n < 1) throw new Error('column must be ≥ 1')
  let out = ''
  let x = n
  while (x > 0) {
    const r = (x - 1) % 26
    out = String.fromCharCode(65 + r) + out
    x = Math.floor((x - 1) / 26)
  }
  return out
}

/** 'My tab' → `'My tab'` (single quotes doubled), always quoted. */
export const quoteSheet = (name: string) => `'${name.replace(/'/g, "''")}'`

/** A1 range covering `cols` columns and `rows` rows from A1 ('Tab'!A1:C10). */
export function a1Range(sheet: string, cols: number, rows: number): string {
  return `${quoteSheet(sheet)}!A1:${columnLetter(Math.max(1, cols))}${Math.max(1, rows)}`
}

/**
 * A cell value. Strings starting with = + - @ (or tab / CR) are prefixed with
 * an apostrophe so Sheets (USER_ENTERED) keeps them as text — no formula
 * injection from customer-typed names, and phones keep their "+".
 */
export function cell(v: unknown): string | number | boolean {
  if (v === null || v === undefined) return ''
  if (typeof v === 'number') return Number.isFinite(v) ? v : ''
  if (typeof v === 'boolean') return v
  if (Array.isArray(v)) return cell(v.map(x => (x === null || x === undefined ? '' : String(x))).join(', '))
  if (typeof v === 'object') return cell(JSON.stringify(v))
  const s = String(v).slice(0, 49000) // a cell holds 50 000 characters
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s
}

export interface Column { key: string; header: string }

export const COLUMNS: Record<Dataset, Column[]> = {
  contacts: [
    { key: 'id', header: 'ID' }, { key: 'name', header: 'Name' }, { key: 'phone', header: 'Phone' }, { key: 'email', header: 'Email' },
    { key: 'tags', header: 'Tags' }, { key: 'lifecycle_stage', header: 'Lifecycle stage' }, { key: 'lead_score', header: 'Lead score' },
    { key: 'source', header: 'Source' }, { key: 'opted_out', header: 'Opted out' }, { key: 'created_at', header: 'Created at' },
  ],
  deals: [
    { key: 'id', header: 'ID' }, { key: 'title', header: 'Title' }, { key: 'value', header: 'Value' }, { key: 'currency', header: 'Currency' },
    { key: 'status', header: 'Status' }, { key: 'stage', header: 'Stage' }, { key: 'pipeline', header: 'Pipeline' },
    { key: 'contact_name', header: 'Contact' }, { key: 'contact_phone', header: 'Contact phone' },
    { key: 'expected_close_date', header: 'Expected close' }, { key: 'created_at', header: 'Created at' }, { key: 'closed_at', header: 'Closed at' },
  ],
  orders: [
    { key: 'number', header: 'Order #' }, { key: 'status', header: 'Status' }, { key: 'payment_status', header: 'Payment' },
    { key: 'customer_name', header: 'Customer' }, { key: 'customer_phone', header: 'Phone' }, { key: 'currency', header: 'Currency' },
    { key: 'total', header: 'Total' }, { key: 'amount_paid', header: 'Paid' }, { key: 'payment_method', header: 'Method' },
    { key: 'source', header: 'Source' }, { key: 'created_at', header: 'Created at' },
  ],
}

const NUMERIC = new Set(['value', 'total', 'amount_paid', 'lead_score'])

/** Header row + one row per record (capped at MAX_ROWS records). */
export function buildRows(dataset: Dataset, records: Record<string, unknown>[]): (string | number | boolean)[][] {
  const cols = COLUMNS[dataset]
  const out: (string | number | boolean)[][] = [cols.map(c => c.header)]
  for (const r of records.slice(0, MAX_ROWS)) {
    out.push(cols.map(c => {
      const v = r[c.key]
      if (NUMERIC.has(c.key) && v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v))) return Number(v)
      return cell(v)
    }))
  }
  return out
}

const HOUR = 3600_000

/**
 * Next run after a run at `from`: always a full hour, so that a run which starts a few
 * minutes late does not push the next one past its hour. Daily: the hour of `planned`
 * (the time this run was meant for) stays, also when the run came late or by hand.
 */
export function nextRunAt(schedule: Schedule, from: Date, planned?: string | null): Date {
  const soon = from.getTime() + 10 * 60_000
  if (schedule === 'hourly') return new Date((Math.floor(soon / HOUR) + 1) * HOUR)
  const plan = Date.parse(String(planned || ''))
  const at = Math.floor((Number.isFinite(plan) ? plan : from.getTime()) / HOUR) * HOUR
  return new Date(at + Math.max(0, Math.floor((soon - at) / (24 * HOUR)) + 1) * 24 * HOUR)
}

/** A job is due when active and next_run_at is unset or not in the future. */
export function isDue(job: { is_active: boolean; next_run_at: string | null; last_status?: string | null; last_run_at?: string | null }, now: Date): boolean {
  if (!job.is_active) return false
  // A run that died mid-way ('running' for > 30 min) may run again.
  if (job.last_status === 'running' && job.last_run_at && now.getTime() - Date.parse(job.last_run_at) < 30 * 60_000) return false
  return !job.next_run_at || Date.parse(job.next_run_at) <= now.getTime()
}

// ── Service account (JWT bearer grant, RFC 7523 as documented by Google) ──

export interface ServiceAccount { client_email: string; private_key: string; token_uri: string; project_id?: string }

/** Validate a pasted service-account key file. Returns null when unusable. */
export function parseServiceAccount(raw: unknown): ServiceAccount | null {
  let j: Record<string, unknown>
  try { j = typeof raw === 'string' ? JSON.parse(raw) : (raw as Record<string, unknown>) } catch { return null }
  if (!j || typeof j !== 'object' || j.type !== 'service_account') return null
  const email = String(j.client_email || '')
  const key = String(j.private_key || '')
  if (!/^[^\s@]+@[^\s@]+\.iam\.gserviceaccount\.com$/.test(email)) return null
  if (!key.includes('BEGIN PRIVATE KEY')) return null
  const tokenUri = String(j.token_uri || 'https://oauth2.googleapis.com/token')
  if (!/^https:\/\/oauth2\.googleapis\.com\/token$/.test(tokenUri)) return null
  return { client_email: email, private_key: key, token_uri: tokenUri, ...(j.project_id ? { project_id: String(j.project_id) } : {}) }
}

export const SHEETS_SCOPE = 'https://www.googleapis.com/auth/spreadsheets'

export function jwtClaims(sa: Pick<ServiceAccount, 'client_email' | 'token_uri'>, scope: string, nowSec: number) {
  return { iss: sa.client_email, scope, aud: sa.token_uri, iat: nowSec, exp: nowSec + 3600 }
}

const b64url = (v: string | Buffer) => Buffer.from(v).toString('base64url')

/** RS256-signed assertion for POST token_uri (grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer). */
export function signServiceAccountJwt(sa: ServiceAccount, scope: string, nowSec = Math.floor(Date.now() / 1000)): string {
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))
  const payload = b64url(JSON.stringify(jwtClaims(sa, scope, nowSec)))
  const signer = createSign('RSA-SHA256')
  signer.update(`${header}.${payload}`)
  return `${header}.${payload}.${signer.sign(sa.private_key).toString('base64url')}`
}

export interface JobInput { name: string; dataset: Dataset; spreadsheet_id: string; sheet_name: string; schedule: Schedule; is_active: boolean; connection_id: string }

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Validates a create (partial = false) or update body. Errors are field names. */
export function validateJobInput(b: Record<string, unknown>, partial: boolean): { ok: true; values: Partial<JobInput> } | { ok: false; field: string } {
  const v: Partial<JobInput> = {}
  const has = (k: string) => b[k] !== undefined
  if (!partial || has('name')) {
    const n = String(b.name ?? '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 120)
    if (!n) return { ok: false, field: 'name' }
    v.name = n
  }
  if (!partial || has('dataset')) { if (!isDataset(b.dataset)) return { ok: false, field: 'dataset' }; v.dataset = b.dataset }
  if (!partial || has('spreadsheet')) {
    const id = parseSpreadsheetId(b.spreadsheet)
    if (!id) return { ok: false, field: 'spreadsheet' }
    v.spreadsheet_id = id
  }
  if (!partial || has('sheet_name')) {
    const s = cleanSheetName(b.sheet_name)
    if (!s) return { ok: false, field: 'sheet_name' }
    v.sheet_name = s
  }
  if (!partial || has('schedule')) { if (!isSchedule(b.schedule)) return { ok: false, field: 'schedule' }; v.schedule = b.schedule }
  if (has('is_active')) { if (typeof b.is_active !== 'boolean') return { ok: false, field: 'is_active' }; v.is_active = b.is_active }
  if (!partial || has('connection_id')) {
    if (typeof b.connection_id !== 'string' || !UUID_RE.test(b.connection_id)) return { ok: false, field: 'connection_id' }
    v.connection_id = b.connection_id
  }
  return { ok: true, values: v }
}
