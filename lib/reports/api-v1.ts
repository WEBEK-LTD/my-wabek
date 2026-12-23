// BI connectors (#104) — auth for /api/v1/reports/*: API key (X-API-Key or
// Authorization: Bearer) with the crm:read scope, or a dashboard session; the
// plan needs allow_bi_connectors (Business).
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { handleCors, rateLimitAsync, rateLimitByKey } from '@/lib/middleware'
import {
  authenticateApiKey, apiKeyHasPermission, apiPlanAllowed, apiAuthMemberCan, MEMBER_FORBIDDEN_ERROR, PLAN_NO_API_ERROR, permissionDeniedError,
} from '@/lib/api-key-auth'
import { apiRecordAccess, type RecordAccess } from '@/lib/governance/scope'
import { reportsAccess, type DB } from './server'

const ipLimiter = rateLimitAsync({ maxRequests: 120, windowMs: 60_000 })

export async function v1Auth(req: NextApiRequest, res: NextApiResponse): Promise<{ db: DB; userId: string; records: RecordAccess } | null> {
  if (handleCors(req, res)) return null
  if (!['GET', 'HEAD'].includes(String(req.method || 'GET').toUpperCase())) { res.setHeader('Allow', 'GET'); res.status(405).json({ error: 'Method not allowed' }); return null }
  if (!(await ipLimiter(req, res))) return null
  const auth = await authenticateApiKey(req, { allowJwt: true, route: '/api/v1/reports' })
  if (!auth) { res.status(401).json({ error: 'Invalid API key' }); return null }
  if (!(await rateLimitByKey(res, `v1r:${auth.keyId || auth.userId}`, { maxRequests: 60, windowMs: 60_000 }))) return null
  if (!(await apiPlanAllowed(auth))) { res.status(403).json(PLAN_NO_API_ERROR); return null }
  if (!apiKeyHasPermission(auth, 'crm:read')) { res.status(403).json(permissionDeniedError('crm:read')); return null }
  if (!(await apiAuthMemberCan(auth, 'reports', 'GET'))) { res.status(403).json(MEMBER_FORBIDDEN_ERROR); return null }
  const access = await reportsAccess(auth.userId).catch(() => null)
  if (!access?.bi) { res.status(403).json({ error: 'Your plan does not include BI connectors', code: 'plan_feature', feature: 'allow_bi_connectors', upgrade_required: true }); return null }
  try {
    return { db: supabaseAdmin(), userId: auth.userId, records: await apiRecordAccess(auth) }
  } catch (e) {
    console.error('[reports] v1:', (e as Error)?.message)
    res.status(500).json({ error: 'Something went wrong' })
    return null
  }
}
