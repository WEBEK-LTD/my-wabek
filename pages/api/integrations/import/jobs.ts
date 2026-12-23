import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireMemberAccess } from '@/lib/auth'
import { sendError } from '@/lib/integrations/api'
import { getProvider } from '@/lib/integrations/registry'
import { integrationGate, listConnections, oauthClientFor, publicConnection } from '@/lib/integrations/server'
import { importJobs } from '@/lib/integrations/import-server'
import { ROLLBACK_DAYS, rollbackAllowed } from '@/lib/integrations/importers'
import { recordAccess } from '@/lib/governance/scope'

// GET /api/integrations/import/jobs — recent imports + whether the plan allows imports + Zoho connections usable as a source.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const user = await requireMemberAccess(req, res, 'contacts')
  if (!user) return
  const db = supabaseAdmin()
  try {
    const [gate, conns, zohoApp, jobs] = await Promise.all([
      integrationGate(user.userId, db),
      listConnections(user.userId, db),
      oauthClientFor(getProvider('zoho_crm')!),
      importJobs(db, user.userId, await recordAccess(user)).order('created_at', { ascending: false }).limit(20),
    ])
    if (jobs.error) throw jobs.error
    return res.status(200).json({
      allowed: gate.features.allow_contact_import,
      zoho: conns.filter(c => c.provider === 'zoho_crm').map(publicConnection),
      zoho_oauth_ready: !!zohoApp,
      // Older rows (before migration 321) have no dry_run / rollback columns.
      jobs: (jobs.data || []).map((j: Record<string, unknown>) => ({
        id: j.id, source: j.source, file_name: j.file_name, status: j.status, strategy: j.strategy, total_rows: j.total_rows,
        created_count: j.created_count, updated_count: j.updated_count, skipped_count: j.skipped_count, invalid_count: j.invalid_count,
        notes_count: j.notes_count ?? 0, created_at: j.created_at, finished_at: j.finished_at,
        rolled_back_at: j.rolled_back_at ?? null, rollback_result: j.rollback_result ?? null,
        can_rollback: rollbackAllowed(j as never).ok && 'rolled_back_at' in j,
      })),
      rollback_days: ROLLBACK_DAYS,
    })
  } catch (e) {
    return sendError(res, e, 'import.jobs')
  }
}
