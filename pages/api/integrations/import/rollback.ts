import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { logAction } from '@/lib/middleware'
import { sendError, str } from '@/lib/integrations/api'
import { importAuth, rollbackImport } from '@/lib/integrations/import-server'
import { recordAccess } from '@/lib/governance/scope'

// POST /api/integrations/import/rollback { job_id } — undo one import batch
// (created contacts deleted, changed contacts restored, imported notes removed;
// contacts edited since the import are kept). Within 30 days of the import.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const db = supabaseAdmin()
  const user = await importAuth(req, res, db, true)
  if (!user) return
  const jobId = str(req.body?.job_id, 40)
  if (!/^[0-9a-f-]{36}$/i.test(jobId)) return res.status(400).json({ error: 'job_id required', code: 'invalid_input' })
  try {
    const r = await rollbackImport(db, req, user, jobId, await recordAccess(user))
    await logAction({ userId: user.actualUserId || user.userId, action: 'contacts_import_rolled_back', resource: 'contacts', details: { job_id: jobId, ...r } })
    return res.status(200).json(r)
  } catch (e) {
    const err = e as { status?: number; code?: string; message?: string }
    if (err.status === 404 || err.status === 409) return res.status(err.status).json({ error: err.message, code: err.code })
    return sendError(res, e, 'import.rollback')
  }
}
