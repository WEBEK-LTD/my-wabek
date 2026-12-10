import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireMemberAccess } from '@/lib/auth'
import { sendError } from '@/lib/integrations/api'
import { integrationGate, listConnections, publicConnection } from '@/lib/integrations/server'

// GET /api/integrations/import/jobs — recent imports + whether the plan allows imports + Zoho connections usable as a source.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const user = await requireMemberAccess(req, res, 'contacts')
  if (!user) return
  const db = supabaseAdmin()
  try {
    const [gate, conns, jobs] = await Promise.all([
      integrationGate(user.userId, db),
      listConnections(user.userId, db),
      db.from('contact_import_jobs').select('id, source, file_name, status, strategy, total_rows, created_count, updated_count, skipped_count, invalid_count, created_at, finished_at')
        .eq('user_id', user.userId).order('created_at', { ascending: false }).limit(10),
    ])
    if (jobs.error) throw jobs.error
    return res.status(200).json({
      allowed: gate.features.allow_contact_import,
      zoho: conns.filter(c => c.provider === 'zoho_crm').map(publicConnection),
      zoho_oauth_ready: !!(process.env.ZOHO_CLIENT_ID && process.env.ZOHO_CLIENT_SECRET),
      jobs: jobs.data || [],
    })
  } catch (e) {
    return sendError(res, e, 'import.jobs')
  }
}
