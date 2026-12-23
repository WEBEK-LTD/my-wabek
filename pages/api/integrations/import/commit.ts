import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { logAction } from '@/lib/middleware'
import { sendError, str } from '@/lib/integrations/api'
import { commitImport, importAuth } from '@/lib/integrations/import-server'
import { MAX_IMPORT_ROWS, toCandidates, type ImportTarget, type Strategy } from '@/lib/integrations/import'
import { isImportSource } from '@/lib/integrations/importers'
import { isMissingDbObject } from '@/lib/db-compat'
import { linkImportToProject } from '@/lib/migration/server'
import { recordAccess } from '@/lib/governance/scope'

export const config = { api: { bodyParser: { sizeLimit: '8mb' } } }

// POST /api/integrations/import/commit { rows, mapping, strategy, source, file_name?, default_cc?, tag?, dry_run?, project_id? }
//   dry_run: count what would be created / updated (with the changed fields of a sample) and write nothing.
//   Every real import is a batch that can be rolled back (POST /api/integrations/import/rollback).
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
      const { contactIds: _ids, ...r } = await commitImport(db, user.userId, cands, strategy, { dryRun: true, access: await recordAccess(user) }) // eslint-disable-line @typescript-eslint/no-unused-vars
      return res.status(200).json({ dry_run: true, ...r })
    } catch (e) { return sendError(res, e, 'import.dry_run') }
  }
  let jobId: string | null = null
  try {
    const access = await recordAccess(user)
    const { data: job, error: jobErr } = await db.from('contact_import_jobs').insert({
      user_id: user.userId, source, file_name: str(req.body?.file_name, 200) || null, status: 'running', mapping, strategy,
      total_rows: rows.length, created_by: user.actualUserId || null,
    }).select('id').single()
    if (jobErr && !isMissingDbObject(jobErr)) throw jobErr
    jobId = job?.id || null
    const { contactIds: _ids, changes: _c, ...r } = await commitImport(db, user.userId, cands, strategy, { jobId, access }) // eslint-disable-line @typescript-eslint/no-unused-vars
    if (jobId) await db.from('contact_import_jobs').update({
      status: 'done', created_count: r.created, updated_count: r.updated, skipped_count: r.skipped + r.limited, invalid_count: r.invalid,
      finished_at: new Date().toISOString(),
    }).eq('id', jobId)
    if (jobId && req.body?.project_id) await linkImportToProject(db, user.userId, String(req.body.project_id), jobId, source, r.created + r.updated)
    await logAction({ userId: user.actualUserId || user.userId, action: 'contacts_imported', resource: 'contacts', details: { source, ...r } })
    return res.status(200).json({ job_id: jobId, ...r })
  } catch (e) {
    if (jobId) await db.from('contact_import_jobs').update({ status: 'failed', error: String((e as Error)?.message || e).slice(0, 300), finished_at: new Date().toISOString() }).eq('id', jobId)
    return sendError(res, e, 'import.commit')
  }
}
