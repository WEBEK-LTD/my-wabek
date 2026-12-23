import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { logAction } from '@/lib/middleware'
import { sendError, str } from '@/lib/integrations/api'
import { commitImport, importJobs, importAuth } from '@/lib/integrations/import-server'
import { MAX_IMPORT_ROWS, toCandidates, type ImportTarget, type Strategy } from '@/lib/integrations/import'
import { isImportSource } from '@/lib/integrations/importers'
import { isMissingDbObject } from '@/lib/db-compat'
import { nameFields } from '@/lib/crm/import-fields'
import { linkImportToProject } from '@/lib/migration/server'
import { recordAccess } from '@/lib/governance/scope'

export const config = { api: { bodyParser: { sizeLimit: '8mb' } }, maxDuration: 26 }

interface Job { id: string; created_at: string; total_rows: number; invalid_count: number; created_count: number; updated_count: number }

// POST /api/integrations/import/commit { rows, mapping, strategy, source, file_name?, default_cc?, tag?, dry_run?, project_id?,
//                                        total_rows?, invalid_rows?, job_id?, more?, field_labels? }
//   field_labels: { field_1: 'header of the column' } names new custom fields.
//   → { created, updated, skipped, limited, left_out: [{ row, reason }] …, batch }  (row: place in `rows`, from 1)
//   dry_run: count what would be created / updated (with the changed fields of a sample) and write nothing.
//   Every real import is a batch that can be rolled back (POST /api/integrations/import/rollback).
//   A file is sent in parts: the first one opens the batch (total_rows and invalid_rows describe the whole file),
//   the next ones name it in job_id, and `more` is true on all but the last.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const db = supabaseAdmin()
  const dryRun = req.body?.dry_run === true
  const user = await importAuth(req, res, db, !dryRun)
  if (!user) return
  const source = isImportSource(req.body?.source) ? String(req.body.source) : 'csv'
  const strategy: Strategy = ['skip', 'update', 'merge'].includes(String(req.body?.strategy)) ? req.body.strategy : 'merge'
  const rows = Array.isArray(req.body?.rows) ? req.body.rows.slice(0, MAX_IMPORT_ROWS) : []
  const mapping = (req.body?.mapping || {}) as Record<string, ImportTarget>
  if (!Object.values(mapping).includes('phone')) return res.status(400).json({ error: 'Map a phone column', code: 'missing_phone_column' })
  const tag = str(req.body?.tag, 50)
  const cands = toCandidates(rows, mapping, { defaultCc: str(req.body?.default_cc, 4).replace(/\D/g, '') || undefined, extraTags: tag ? [tag] : [] })
  if (dryRun) {
    try {
      const { contactIds: _ids, ...r } = await commitImport(db, user.userId, cands, strategy, { dryRun: true, source, access: await recordAccess(user) }) // eslint-disable-line @typescript-eslint/no-unused-vars
      return res.status(200).json({ dry_run: true, ...r })
    } catch (e) { return sendError(res, e, 'import.dry_run') }
  }

  const count = (v: unknown, fallback: number) => (Number.isInteger(v) ? Math.min(MAX_IMPORT_ROWS, Math.max(0, v as number)) : fallback)
  const columns = 'id, created_at, total_rows, invalid_count, created_count, updated_count'
  let job: Job | null = null
  // What the batch has saved so far, counted from its records: also right after a part that stopped half way.
  const saved = async (id: string) => {
    const [created_count, updated_count] = await Promise.all(['created', 'updated'].map(async action =>
      (await db.from('contact_import_items').select('id', { count: 'exact', head: true }).eq('job_id', id).eq('action', action)).count || 0))
    return { created_count, updated_count }
  }
  try {
    const access = await recordAccess(user)
    const jobId = str(req.body?.job_id, 36)
    if (jobId) {
      const { data, error } = /^[0-9a-f-]{36}$/i.test(jobId)
        ? await importJobs(db, user.userId, access).eq('id', jobId).eq('source', source)
          .neq('status', 'rolled_back').is('rollback_result', null).maybeSingle()
        : { data: null, error: null }
      if (error) throw error
      if (!data) return res.status(409).json({ error: 'This import was closed or undone. Start it again.', code: 'import_closed' })
      job = data as Job
    } else {
      const { data, error } = await db.from('contact_import_jobs').insert({
        user_id: user.userId, source, file_name: str(req.body?.file_name, 200) || null, status: 'running', mapping, strategy,
        total_rows: count(req.body?.total_rows, rows.length), invalid_count: count(req.body?.invalid_rows, 0), created_by: user.actualUserId || null,
      }).select(columns).single()
      if (error && !isMissingDbObject(error)) throw error
      job = data as Job | null
    }
    if (!jobId) await nameFields(db, user.userId, req.body?.field_labels)
    const { contactIds: _ids, changes: _c, ...r } = await commitImport(db, user.userId, cands, strategy, { source, jobId: job?.id, startedAt: job?.created_at, access }) // eslint-disable-line @typescript-eslint/no-unused-vars
    let batch = { created: r.created, updated: r.updated }
    if (job) {
      const done = await saved(job.id)
      const invalid = job.invalid_count + r.invalid
      const patch = { ...done, invalid_count: invalid, skipped_count: Math.max(0, job.total_rows - done.created_count - done.updated_count - invalid) }
      const { error } = await db.from('contact_import_jobs').update({ status: 'done', error: null, ...patch, finished_at: new Date().toISOString() }).eq('id', job.id)
      if (error) throw error
      batch = { created: done.created_count, updated: done.updated_count }
    }
    if (req.body?.more !== true) {
      if (job && req.body?.project_id) await linkImportToProject(db, user.userId, String(req.body.project_id), job.id, source, batch.created + batch.updated)
      await logAction({ userId: user.actualUserId || user.userId, action: 'contacts_imported', resource: 'contacts', details: { source, skipped: r.skipped, invalid: r.invalid, limited: r.limited, ...batch } })
    }
    return res.status(200).json({ job_id: job?.id || null, ...r, batch })
  } catch (e) {
    if (job) await db.from('contact_import_jobs').update({ status: 'failed', error: String((e as Error)?.message || e).slice(0, 300), ...(await saved(job.id)), finished_at: new Date().toISOString() }).eq('id', job.id)
    return sendError(res, e, 'import.commit')
  }
}
