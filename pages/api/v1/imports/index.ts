// Public API — contact import batches (#130).
//   GET /api/v1/imports?limit=   (contacts:read) — newest first, with rollback availability
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { handleCors, rateLimitAsync, rateLimitByKey } from '@/lib/middleware'
import { authenticateApiKey, apiAuthMemberCan, apiKeyHasPermission, apiPlanAllowed, MEMBER_FORBIDDEN_ERROR, PLAN_NO_API_ERROR, permissionDeniedError } from '@/lib/api-key-auth'
import { importJobs } from '@/lib/integrations/import-server'
import { rollbackAllowed } from '@/lib/integrations/importers'
import { apiRecordAccess } from '@/lib/governance/scope'

const ipLimiter = rateLimitAsync({ maxRequests: 300, windowMs: 60 * 1000 })

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (handleCors(req, res)) return
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  if (!(await ipLimiter(req, res))) return
  const auth = await authenticateApiKey(req, { allowJwt: true, route: '/api/v1/imports' })
  if (!auth) return res.status(401).json({ error: 'Invalid API key', code: 'unauthorized' })
  if (!(await rateLimitByKey(res, `v1:${auth.keyId || auth.userId}`, { maxRequests: 100, windowMs: 60 * 1000 }))) return
  if (!(await apiPlanAllowed(auth))) return res.status(403).json(PLAN_NO_API_ERROR)
  if (!apiKeyHasPermission(auth, 'contacts:read')) return res.status(403).json(permissionDeniedError('contacts:read'))
  if (!(await apiAuthMemberCan(auth, 'contacts', 'GET'))) return res.status(403).json(MEMBER_FORBIDDEN_ERROR)
  const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit || '20'), 10) || 20))
  const { data, error } = await importJobs(supabaseAdmin(), auth.userId, await apiRecordAccess(auth)).order('created_at', { ascending: false }).limit(limit)
  if (error) return res.status(500).json({ error: 'Could not load imports', code: 'server_error' })
  return res.status(200).json({
    data: (data || []).map(j => ({
      id: j.id, source: j.source, file_name: j.file_name, status: j.status, total_rows: j.total_rows,
      created: j.created_count, updated: j.updated_count, skipped: j.skipped_count, invalid: j.invalid_count, notes: j.notes_count ?? 0,
      project_id: j.project_id ?? null, created_at: j.created_at, finished_at: j.finished_at,
      rolled_back_at: j.rolled_back_at ?? null, can_rollback: rollbackAllowed(j).ok,
    })),
  })
}
