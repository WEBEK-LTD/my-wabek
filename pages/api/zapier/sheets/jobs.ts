import type { NextApiRequest, NextApiResponse } from 'next'
import { requireChannels, chDbError, underLimit } from '@/lib/channels/plan'
import { validateJobInput } from '@/lib/automation-hooks/sheets-core'
import { accessTokenFor, runJob, spreadsheetTitle, type ConnectionRow, type JobRow } from '@/lib/automation-hooks/sheets'

export const config = { maxDuration: 26 }

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const FIELDS = 'id, connection_id, name, dataset, spreadsheet_id, sheet_name, schedule, is_active, last_run_at, next_run_at, last_status, last_error, last_rows, created_at'

// POST   /api/zapier/sheets/jobs { name, dataset, spreadsheet (URL or id), sheet_name, schedule, connection_id }
//        → 201 { job }   checks that the connection can open the spreadsheet; counts against max_sheets_syncs
// POST   /api/zapier/sheets/jobs { action: 'run', id } → { job, rows }   run now
// PUT    /api/zapier/sheets/jobs { id, …fields }   edit / pause / resume
// DELETE /api/zapier/sheets/jobs?id=
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!['POST', 'PUT', 'DELETE'].includes(String(req.method))) return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireChannels(req, res, { area: 'integrations', feature: 'allow_google_sheets', write: true })
  if (!ctx) return
  const { db, ownerId } = ctx
  const body = (req.body || {}) as Record<string, unknown>
  try {
    const loadJob = async (id: string) => (await db.from('sheets_sync_jobs').select('*').eq('id', id).eq('user_id', ownerId).maybeSingle()).data as JobRow | null
    const canOpen = async (connectionId: string, spreadsheetId: string): Promise<string | null> => {
      const { data: conn } = await db.from('google_sheets_connections').select('*').eq('id', connectionId).eq('user_id', ownerId).maybeSingle()
      if (!conn) return 'connection'
      try { await spreadsheetTitle(await accessTokenFor(conn as ConnectionRow), spreadsheetId); return null } catch (e) { return (e as Error)?.message || 'failed' }
    }

    if (req.method === 'DELETE') {
      const id = String(req.query.id || '')
      if (!UUID_RE.test(id)) return res.status(400).json({ error: 'Invalid id', code: 'invalid_id' })
      const { data, error } = await db.from('sheets_sync_jobs').delete().eq('id', id).eq('user_id', ownerId).select('id')
      if (error) throw error
      if (!data?.length) return res.status(404).json({ error: 'Sync not found' })
      return res.status(200).json({ deleted: true })
    }

    if (req.method === 'POST' && body.action === 'run') {
      const id = String(body.id || '')
      if (!UUID_RE.test(id)) return res.status(400).json({ error: 'Invalid id', code: 'invalid_id' })
      const job = await loadJob(id)
      if (!job) return res.status(404).json({ error: 'Sync not found' })
      const r = await runJob(db, job)
      const fresh = await db.from('sheets_sync_jobs').select(FIELDS).eq('id', id).maybeSingle()
      if (!r.ok && r.error === 'running') return res.status(409).json({ error: 'This sync is already running', code: 'running', job: fresh.data })
      return res.status(r.ok ? 200 : 502).json({ job: fresh.data, rows: r.rows ?? null, ...(r.ok ? {} : { error: r.error, code: r.error }) })
    }

    if (req.method === 'POST') {
      const v = validateJobInput(body, false)
      if (!v.ok) return res.status(400).json({ error: `Invalid ${v.field}`, code: 'invalid_input', field: v.field })
      const { count } = await db.from('sheets_sync_jobs').select('id', { count: 'exact', head: true }).eq('user_id', ownerId)
      if (!underLimit(ctx.plan.limits.max_sheets_syncs, count || 0)) return res.status(403).json({ error: 'Your plan’s sync limit is reached', code: 'plan_limit', limit: ctx.plan.limits.max_sheets_syncs })
      const bad = await canOpen(v.values.connection_id!, v.values.spreadsheet_id!)
      if (bad) return res.status(400).json({ error: 'The spreadsheet could not be opened', code: bad === 'connection' ? 'invalid_input' : bad, field: bad === 'connection' ? 'connection_id' : 'spreadsheet' })
      const { data, error } = await db.from('sheets_sync_jobs').insert({ ...v.values, user_id: ownerId, created_by: ctx.actorId, is_active: v.values.is_active ?? true, next_run_at: null })
        .select(FIELDS).single()
      if (error) throw error
      return res.status(201).json({ job: data })
    }

    // PUT
    const id = String(body.id || '')
    if (!UUID_RE.test(id)) return res.status(400).json({ error: 'Invalid id', code: 'invalid_id' })
    const job = await loadJob(id)
    if (!job) return res.status(404).json({ error: 'Sync not found' })
    const v = validateJobInput(body, true)
    if (!v.ok) return res.status(400).json({ error: `Invalid ${v.field}`, code: 'invalid_input', field: v.field })
    if (v.values.spreadsheet_id || v.values.connection_id) {
      const bad = await canOpen(v.values.connection_id || job.connection_id, v.values.spreadsheet_id || job.spreadsheet_id)
      if (bad) return res.status(400).json({ error: 'The spreadsheet could not be opened', code: bad === 'connection' ? 'invalid_input' : bad, field: bad === 'connection' ? 'connection_id' : 'spreadsheet' })
    }
    const patch: Record<string, unknown> = { ...v.values, updated_at: new Date().toISOString() }
    if (v.values.schedule && v.values.schedule !== job.schedule) patch.next_run_at = null
    if (v.values.is_active === true && job.last_error && ['plan', 'limit'].includes(job.last_error)) patch.last_error = null
    const { data, error } = await db.from('sheets_sync_jobs').update(patch).eq('id', id).eq('user_id', ownerId).select(FIELDS).single()
    if (error) throw error
    return res.status(200).json({ job: data })
  } catch (e) {
    return chDbError(res, e, 'sheets jobs')
  }
}
