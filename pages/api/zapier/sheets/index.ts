import type { NextApiRequest, NextApiResponse } from 'next'
import { requireChannels, chDbError } from '@/lib/channels/plan'
import { publicConnection, sheetsOAuthConfig, type ConnectionRow } from '@/lib/automation-hooks/sheets'

// GET /api/zapier/sheets → { connections, jobs, oauth_available, max_jobs }
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireChannels(req, res, { area: 'integrations', feature: 'allow_google_sheets' })
  if (!ctx) return
  try {
    const [conns, jobs] = await Promise.all([
      ctx.db.from('google_sheets_connections').select('*').eq('user_id', ctx.ownerId).order('created_at'),
      ctx.db.from('sheets_sync_jobs').select('id, connection_id, name, dataset, spreadsheet_id, sheet_name, schedule, is_active, last_run_at, next_run_at, last_status, last_error, last_rows, created_at')
        .eq('user_id', ctx.ownerId).order('created_at', { ascending: true }),
    ])
    if (conns.error) throw conns.error
    if (jobs.error) throw jobs.error
    return res.status(200).json({
      connections: ((conns.data || []) as ConnectionRow[]).map(publicConnection),
      jobs: jobs.data || [],
      oauth_available: !!(await sheetsOAuthConfig()),
      max_jobs: ctx.plan.limits.max_sheets_syncs,
    })
  } catch (e) {
    return chDbError(res, e, 'sheets list')
  }
}
