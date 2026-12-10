import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { logAction } from '@/lib/middleware'
import { sendError, str } from '@/lib/integrations/api'
import { commitImport, importAuth } from '@/lib/integrations/import-server'
import { MAX_IMPORT_ROWS, toCandidates, type ImportTarget, type Strategy } from '@/lib/integrations/import'
import { isMissingDbObject } from '@/lib/db-compat'

export const config = { api: { bodyParser: { sizeLimit: '8mb' } } }

const SOURCES = ['csv', 'xlsx', 'hubspot', 'zoho_crm']

// POST /api/integrations/import/commit { rows, mapping, strategy, source, file_name?, default_cc?, tag? }
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const db = supabaseAdmin()
  const user = await importAuth(req, res, db, true)
  if (!user) return
  const source = SOURCES.includes(String(req.body?.source)) ? String(req.body.source) : 'csv'
  const strategy: Strategy = ['skip', 'update', 'merge'].includes(String(req.body?.strategy)) ? req.body.strategy : 'merge'
  const rows = Array.isArray(req.body?.rows) ? req.body.rows.slice(0, MAX_IMPORT_ROWS) : []
  const mapping = (req.body?.mapping || {}) as Record<string, ImportTarget>
  if (!Object.values(mapping).includes('phone')) return res.status(400).json({ error: 'Map a phone column', code: 'missing_phone_column' })
  const tag = str(req.body?.tag, 50)
  let jobId: string | null = null
  try {
    const { data: job, error: jobErr } = await db.from('contact_import_jobs').insert({
      user_id: user.userId, source, file_name: str(req.body?.file_name, 200) || null, status: 'running', mapping, strategy,
      total_rows: rows.length, created_by: user.actualUserId || null,
    }).select('id').single()
    if (jobErr && !isMissingDbObject(jobErr)) throw jobErr
    jobId = job?.id || null
    const cands = toCandidates(rows, mapping, { defaultCc: str(req.body?.default_cc, 4).replace(/\D/g, '') || undefined, extraTags: tag ? [tag] : [] })
    const r = await commitImport(db, user.userId, cands, strategy)
    if (jobId) await db.from('contact_import_jobs').update({
      status: 'done', created_count: r.created, updated_count: r.updated, skipped_count: r.skipped + r.limited, invalid_count: r.invalid,
      finished_at: new Date().toISOString(),
    }).eq('id', jobId)
    await logAction({ userId: user.actualUserId || user.userId, action: 'contacts_imported', resource: 'contacts', details: { source, ...r } })
    return res.status(200).json({ job_id: jobId, ...r })
  } catch (e) {
    if (jobId) await db.from('contact_import_jobs').update({ status: 'failed', error: String((e as Error)?.message || e).slice(0, 300), finished_at: new Date().toISOString() }).eq('id', jobId)
    return sendError(res, e, 'import.commit')
  }
}
