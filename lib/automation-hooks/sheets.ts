// Google Sheets sync — server side. Scheduled export of the account's
// contacts / deals / orders to a tab of a spreadsheet the account owns.
//
// Two ways to connect (one of each per account, table google_sheets_connections):
//   oauth            Google sign-in (OAuth 2.0 web-server flow, offline access,
//                    scope spreadsheets + openid email). Platform env:
//                    GOOGLE_SHEETS_CLIENT_ID / GOOGLE_SHEETS_CLIENT_SECRET, redirect URI
//                    <app>/api/zapier/sheets/google/callback.
//   service_account  The account pastes its own service-account key file and
//                    shares the spreadsheet with the client_email (no platform env).
// Credentials are sealed with lib/secret-box. Endpoints follow Google's
// documented REST APIs (OAuth 2.0, Sheets API v4).
import { supabaseAdmin } from '@/lib/supabase'
import { platformKeys } from '@/lib/platform-keys'
import { decryptSecret, encryptSecret } from '@/lib/secret-box'
import { appBaseUrl } from '@/lib/email'
import { getChPlan } from '@/lib/channels/plan'
import {
  MAX_ROWS, SHEETS_SCOPE, a1Range, buildRows, columnLetter, isDue, nextRunAt, quoteSheet, signServiceAccountJwt,
  type Dataset, type Schedule, type ServiceAccount,
} from './sheets-core'

type DB = ReturnType<typeof supabaseAdmin>

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth'
const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke'
const SHEETS_API = 'https://sheets.googleapis.com/v4/spreadsheets'

export interface ConnectionRow {
  id: string; user_id: string; kind: 'oauth' | 'service_account'; email: string | null
  credentials: string; last_error: string | null; created_at: string; updated_at: string
}
export interface JobRow {
  id: string; user_id: string; connection_id: string; name: string; dataset: Dataset; spreadsheet_id: string
  sheet_name: string; schedule: Schedule; is_active: boolean; last_run_at: string | null; next_run_at: string | null
  last_status: 'ok' | 'error' | 'running' | null; last_error: string | null; last_rows: number | null
  created_at: string; updated_at: string
}

export const publicConnection = (c: ConnectionRow) => ({ id: c.id, kind: c.kind, email: c.email, last_error: c.last_error, created_at: c.created_at })

// ── OAuth (platform app) ──────────────────────────────────────────────────

export async function sheetsOAuthConfig(): Promise<{ clientId: string; clientSecret: string } | null> {
  const { GOOGLE_SHEETS_CLIENT_ID: clientId, GOOGLE_SHEETS_CLIENT_SECRET: clientSecret } = await platformKeys(['GOOGLE_SHEETS_CLIENT_ID', 'GOOGLE_SHEETS_CLIENT_SECRET'] as const)
  return clientId && clientSecret ? { clientId, clientSecret } : null
}
export const sheetsRedirectUri = () => `${appBaseUrl()}/api/zapier/sheets/google/callback`

export async function sheetsAuthUrl(state: string): Promise<string | null> {
  const cfg = await sheetsOAuthConfig()
  if (!cfg) return null
  const q = new URLSearchParams({
    client_id: cfg.clientId, redirect_uri: sheetsRedirectUri(), response_type: 'code',
    scope: ['openid', 'email', SHEETS_SCOPE].join(' '), access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true', state,
  })
  return `${AUTH_URL}?${q.toString()}`
}

async function postForm(url: string, form: Record<string, string>): Promise<{ status: number; json: Record<string, unknown> }> {
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), 15000)
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form).toString(), signal: ctrl.signal })
    return { status: r.status, json: await r.json().catch(() => ({})) as Record<string, unknown> }
  } finally { clearTimeout(t) }
}

export async function exchangeSheetsCode(code: string): Promise<{ refreshToken: string; email: string | null }> {
  const cfg = await sheetsOAuthConfig()
  if (!cfg) throw new Error('google_not_configured')
  const r = await postForm(TOKEN_URL, { code, client_id: cfg.clientId, client_secret: cfg.clientSecret, redirect_uri: sheetsRedirectUri(), grant_type: 'authorization_code' })
  const refresh = r.json.refresh_token
  if (r.status !== 200 || typeof refresh !== 'string') throw new Error('no_refresh_token')
  let email: string | null = null
  try {
    const payload = JSON.parse(Buffer.from(String(r.json.id_token || '').split('.')[1] || '', 'base64url').toString('utf8'))
    email = typeof payload?.email === 'string' ? payload.email : null
  } catch { /* cosmetic */ }
  return { refreshToken: refresh, email }
}

// ── Credentials at rest ─────────────────────────────────────────────────────

const aad = (userId: string, kind: ConnectionRow['kind']) => `google_sheets_connections:${userId}:${kind}`
export const sealCredentials = (userId: string, kind: ConnectionRow['kind'], value: string | ServiceAccount) =>
  encryptSecret(typeof value === 'string' ? value : JSON.stringify(value), aad(userId, kind))

function openCredentials(c: ConnectionRow): { refreshToken?: string; sa?: ServiceAccount } | null {
  const plain = decryptSecret(c.credentials, aad(c.user_id, c.kind))
  if (!plain) return null
  if (c.kind === 'oauth') return { refreshToken: plain }
  try { return { sa: JSON.parse(plain) as ServiceAccount } } catch { return null }
}

export async function saveConnection(db: DB, userId: string, actorId: string, kind: ConnectionRow['kind'], email: string | null, sealed: string): Promise<ConnectionRow> {
  const now = new Date().toISOString()
  const { data, error } = await db.from('google_sheets_connections').upsert({
    user_id: userId, kind, email, credentials: sealed, connected_by: actorId, last_error: null, updated_at: now,
  }, { onConflict: 'user_id,kind' }).select('*').single()
  if (error) throw error
  return data as ConnectionRow
}

/** Revokes an OAuth grant at Google (best effort) — the row is deleted by the caller. */
export async function revokeConnection(c: ConnectionRow): Promise<void> {
  if (c.kind !== 'oauth') return
  const cred = openCredentials(c)
  if (!cred?.refreshToken) return
  await postForm(REVOKE_URL, { token: cred.refreshToken }).catch(() => {})
}

// ── Access tokens ───────────────────────────────────────────────────────────

const tokenCache = new Map<string, { token: string; exp: number }>()
// The row keeps its id when another account is connected in its place.
const cacheKey = (c: ConnectionRow) => `${c.id}:${c.updated_at}`

export async function accessTokenFor(c: ConnectionRow): Promise<string> {
  const hit = tokenCache.get(cacheKey(c))
  if (hit && hit.exp > Date.now() + 60_000) return hit.token
  const cred = openCredentials(c)
  if (!cred) throw new Error('credentials_unreadable')
  let r: { status: number; json: Record<string, unknown> }
  if (c.kind === 'oauth') {
    const cfg = await sheetsOAuthConfig()
    if (!cfg) throw new Error('google_not_configured')
    r = await postForm(TOKEN_URL, { client_id: cfg.clientId, client_secret: cfg.clientSecret, refresh_token: cred.refreshToken || '', grant_type: 'refresh_token' })
  } else {
    const sa = cred.sa!
    r = await postForm(sa.token_uri, { grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: signServiceAccountJwt(sa, SHEETS_SCOPE) })
  }
  const token = r.json.access_token
  if (r.status !== 200 || typeof token !== 'string') {
    throw new Error(r.json.error === 'invalid_grant' ? 'google_access_revoked' : `google_token_${r.status}`)
  }
  tokenCache.set(cacheKey(c), { token, exp: Date.now() + (Number(r.json.expires_in) || 3600) * 1000 })
  return token
}

/** Service account: proves the key works (token request only). */
export async function testServiceAccount(sa: ServiceAccount): Promise<boolean> {
  const r = await postForm(sa.token_uri, { grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: signServiceAccountJwt(sa, SHEETS_SCOPE) }).catch(() => null)
  return !!r && r.status === 200 && typeof r.json.access_token === 'string'
}

// ── Sheets API v4 ───────────────────────────────────────────────────────────

async function sheetsCall(token: string, method: string, url: string, body?: unknown): Promise<Record<string, unknown>> {
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), 20000)
  try {
    const r = await fetch(url, {
      method, signal: ctrl.signal,
      headers: { Authorization: `Bearer ${token}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    })
    const json = await r.json().catch(() => ({})) as Record<string, unknown>
    if (r.status === 403) throw new Error('sheet_forbidden')
    if (r.status === 404) throw new Error('sheet_not_found')
    if (r.status < 200 || r.status >= 300) throw new Error(`sheets_${r.status}`)
    return json
  } finally { clearTimeout(t) }
}

/** Title of the spreadsheet (and proves access to it). */
export async function spreadsheetTitle(token: string, spreadsheetId: string): Promise<{ title: string; tabs: string[] }> {
  const { title, tabs } = await spreadsheetInfo(token, spreadsheetId)
  return { title, tabs: tabs.map(t => t.title) }
}

interface TabInfo { id: number; title: string; rows: number; cols: number }
async function spreadsheetInfo(token: string, spreadsheetId: string): Promise<{ title: string; tabs: TabInfo[] }> {
  const meta = await sheetsCall(token, 'GET', `${SHEETS_API}/${spreadsheetId}?fields=properties.title,sheets.properties(sheetId,title,gridProperties(rowCount,columnCount))`)
  type Props = { sheetId?: number; title?: string; gridProperties?: { rowCount?: number; columnCount?: number } }
  const tabs = ((meta.sheets as { properties?: Props }[] | undefined) || []).map(({ properties: p }) => (
    { id: Number(p?.sheetId) || 0, title: String(p?.title || ''), rows: Number(p?.gridProperties?.rowCount) || 0, cols: Number(p?.gridProperties?.columnCount) || 0 }))
  return { title: String((meta.properties as { title?: string } | undefined)?.title || ''), tabs }
}

export async function writeTab(token: string, spreadsheetId: string, sheetName: string, rows: (string | number | boolean)[][]): Promise<void> {
  const cols = rows[0]?.length || 1
  const change = (request: unknown) => sheetsCall(token, 'POST', `${SHEETS_API}/${spreadsheetId}:batchUpdate`, { requests: [request] })
  const tab = (await spreadsheetInfo(token, spreadsheetId)).tabs.find(t => t.title === sheetName)
  if (!tab) {
    await change({ addSheet: { properties: { title: sheetName, gridProperties: { rowCount: Math.max(1000, rows.length), columnCount: Math.max(26, cols) } } } })
  } else if (tab.rows < rows.length || tab.cols < cols) {
    // Google refuses values outside the grid (a new tab has 1,000 rows).
    await change({ updateSheetProperties: {
      properties: { sheetId: tab.id, gridProperties: { rowCount: Math.max(tab.rows, rows.length), columnCount: Math.max(tab.cols, cols) } },
      fields: 'gridProperties.rowCount,gridProperties.columnCount',
    } })
  }
  const range = a1Range(sheetName, cols, rows.length)
  await sheetsCall(token, 'PUT', `${SHEETS_API}/${spreadsheetId}/values/${encodeURIComponent(range)}?valueInputOption=USER_ENTERED`, {
    range, majorDimension: 'ROWS', values: rows,
  })
  // What an earlier, longer or wider sync left behind goes last, so that a failed run never leaves the tab empty.
  if (tab) {
    const rest = [
      ...(tab.rows > rows.length ? [`${quoteSheet(sheetName)}!A${rows.length + 1}:${columnLetter(tab.cols)}${tab.rows}`] : []),
      ...(tab.cols > cols ? [`${quoteSheet(sheetName)}!${columnLetter(cols + 1)}1:${columnLetter(tab.cols)}${tab.rows}`] : []),
    ]
    if (rest.length) await sheetsCall(token, 'POST', `${SHEETS_API}/${spreadsheetId}/values:batchClear`, { ranges: rest })
  }
}

// ── Datasets ────────────────────────────────────────────────────────────────

const PAGE = 1000

async function pageAll(fetchPage: (from: number, to: number) => PromiseLike<{ data: Record<string, unknown>[] | null; error: unknown }>): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = []
  for (let from = 0; from < MAX_ROWS; from += PAGE) {
    const { data, error } = await fetchPage(from, Math.min(from + PAGE, MAX_ROWS) - 1)
    if (error) throw error
    out.push(...(data || []))
    if (!data || data.length < PAGE) break
  }
  return out.reverse()
}

/** The rows of a sync, oldest first. An account with more than MAX_ROWS gets its newest ones. */
export async function loadDataset(db: DB, userId: string, dataset: Dataset): Promise<Record<string, unknown>[]> {
  if (dataset === 'contacts') {
    return pageAll((a, b) => db.from('contacts').select('id, name, phone, email, tags, lifecycle_stage, lead_score, source, opted_out, created_at')
      .eq('user_id', userId).order('created_at', { ascending: false }).order('id').range(a, b))
  }
  if (dataset === 'orders') {
    return pageAll((a, b) => db.from('commerce_orders').select('number, status, payment_status, customer_name, customer_phone, currency, total, amount_paid, payment_method, source, created_at')
      .eq('user_id', userId).order('created_at', { ascending: false }).order('id').range(a, b))
  }
  const deals = await pageAll((a, b) => db.from('crm_deals').select('id, title, value, currency, status, stage_id, pipeline_id, contact_id, expected_close_date, created_at, closed_at')
    .eq('user_id', userId).order('created_at', { ascending: false }).order('id').range(a, b))
  const [stages, pipelines] = await Promise.all([
    db.from('crm_stages').select('id, name').eq('user_id', userId),
    db.from('crm_pipelines').select('id, name').eq('user_id', userId),
  ])
  if (stages.error || pipelines.error) throw stages.error || pipelines.error
  const stageName = new Map((stages.data || []).map(s => [s.id as string, s.name as string]))
  const pipeName = new Map((pipelines.data || []).map(p => [p.id as string, p.name as string]))
  const contactIds = Array.from(new Set(deals.map(d => d.contact_id).filter(Boolean) as string[]))
  const contacts = new Map<string, { name: string | null; phone: string | null }>()
  for (let i = 0; i < contactIds.length; i += 200) {
    const { data, error } = await db.from('contacts').select('id, name, phone').eq('user_id', userId).in('id', contactIds.slice(i, i + 200))
    if (error) throw error
    for (const c of data || []) contacts.set(c.id as string, { name: (c.name as string) || null, phone: (c.phone as string) || null })
  }
  return deals.map(d => ({
    ...d,
    stage: stageName.get(String(d.stage_id)) || null,
    pipeline: pipeName.get(String(d.pipeline_id)) || null,
    contact_name: d.contact_id ? contacts.get(String(d.contact_id))?.name ?? null : null,
    contact_phone: d.contact_id ? contacts.get(String(d.contact_id))?.phone ?? null : null,
  }))
}

// ── Running jobs ────────────────────────────────────────────────────────────

/** Error codes shown in the dashboard (locale keys err_<code>). */
export const RUN_ERRORS = ['sheet_forbidden', 'sheet_not_found', 'google_access_revoked', 'google_not_configured', 'credentials_unreadable', 'plan', 'limit', 'failed'] as const
const errorCode = (e: unknown): string => {
  const m = (e as Error)?.message || ''
  return (RUN_ERRORS as readonly string[]).includes(m) ? m : 'failed'
}

export async function runJob(db: DB, job: JobRow): Promise<{ ok: boolean; rows?: number; error?: string }> {
  const startedAt = new Date()
  // Claim: only one run per job at a time (a stale 'running' older than 30 min may be retaken).
  const { data: claimed } = await db.from('sheets_sync_jobs').update({ last_status: 'running', last_run_at: startedAt.toISOString() })
    .eq('id', job.id).or(`last_status.is.null,last_status.neq.running,last_run_at.lt.${new Date(startedAt.getTime() - 30 * 60_000).toISOString()}`)
    .select('id')
  if (!claimed?.length) return { ok: false, error: 'running' }
  const finish = async (patch: Record<string, unknown>) => {
    await db.from('sheets_sync_jobs').update({ ...patch, next_run_at: nextRunAt(job.schedule, startedAt, job.next_run_at).toISOString(), updated_at: new Date().toISOString() }).eq('id', job.id)
  }
  let conn: ConnectionRow | null = null
  try {
    const found = await db.from('google_sheets_connections').select('*').eq('id', job.connection_id).eq('user_id', job.user_id).maybeSingle()
    if (found.error) throw found.error
    conn = found.data as ConnectionRow | null
    if (!conn) throw new Error('credentials_unreadable')
    const token = await accessTokenFor(conn)
    const records = await loadDataset(db, job.user_id, job.dataset)
    const rows = buildRows(job.dataset, records)
    await writeTab(token, job.spreadsheet_id, job.sheet_name, rows)
    await finish({ last_status: 'ok', last_error: null, last_rows: rows.length - 1 })
    return { ok: true, rows: rows.length - 1 }
  } catch (e) {
    if (conn && (e as Error)?.message === 'sheets_401') tokenCache.delete(cacheKey(conn))
    const code = errorCode(e)
    if (code === 'failed') console.error('[sheets] job failed:', job.id, (e as Error)?.message)
    await finish({ last_status: 'error', last_error: code })
    if (code === 'google_access_revoked') await db.from('google_sheets_connections').update({ last_error: code }).eq('id', job.connection_id)
    return { ok: false, error: code }
  }
}

/** Ids of the jobs an account may run: its first `max` active jobs (-1 = all). */
export function allowedJobIds(jobs: Pick<JobRow, 'id' | 'is_active' | 'created_at'>[], max: number): Set<string> {
  const active = jobs.filter(j => j.is_active).sort((a, b) => a.created_at.localeCompare(b.created_at))
  return new Set((max < 0 ? active : active.slice(0, Math.max(0, max))).map(j => j.id))
}

/**
 * Cron: the due jobs, longest waiting first, honouring the plan flag and max_sheets_syncs.
 * What there is no time for stays due and is taken by the next call.
 */
export async function runDueJobs(now = new Date(), budgetMs = 20_000): Promise<{ ran: number; succeeded: number; skipped: number }> {
  const until = Date.now() + budgetMs
  const db = supabaseAdmin()
  const { data, error } = await db.from('sheets_sync_jobs').select('*').eq('is_active', true)
    .or(`next_run_at.is.null,next_run_at.lte.${now.toISOString()}`).order('next_run_at', { ascending: true, nullsFirst: true }).limit(25)
  if (error) { console.error('[sheets] due jobs:', error.message); return { ran: 0, succeeded: 0, skipped: 0 } }
  const due = ((data || []) as JobRow[]).filter(j => isDue(j, now))
  const allowedByUser = new Map<string, Set<string> | null>()
  let ran = 0, succeeded = 0, skipped = 0
  for (const job of due) {
    // The first one always gets its turn; the others only when a usual run still fits.
    if (ran && until - Date.now() < 8000) break
    if (!allowedByUser.has(job.user_id)) {
      try {
        const plan = await getChPlan(job.user_id)
        if (!plan.features.allow_google_sheets) allowedByUser.set(job.user_id, null)
        else {
          const { data: all, error: failed } = await db.from('sheets_sync_jobs').select('id, is_active, created_at').eq('user_id', job.user_id)
          if (failed) throw failed
          allowedByUser.set(job.user_id, allowedJobIds((all || []) as JobRow[], plan.limits.max_sheets_syncs))
        }
      } catch (e) { console.error('[sheets] plan:', (e as Error)?.message); continue } // still due: asked again at the next call
    }
    const allowed = allowedByUser.get(job.user_id)
    if (!allowed || !allowed.has(job.id)) {
      skipped++
      await db.from('sheets_sync_jobs').update({ last_status: 'error', last_error: allowed ? 'limit' : 'plan', next_run_at: nextRunAt(job.schedule, now, job.next_run_at).toISOString() }).eq('id', job.id)
      continue
    }
    ran++
    if ((await runJob(db, job)).ok) succeeded++
  }
  return { ran, succeeded, skipped }
}
