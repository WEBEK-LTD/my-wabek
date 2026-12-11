// Public REST API (/api/v1/journeys/*, /api/v1/landing-pages) — shared auth.
// API key (X-API-Key / Authorization: Bearer) or a dashboard session; GET needs
// crm:read, writes need crm:write; team members need the Journeys section;
// the plan needs the feature.
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { handleCors, rateLimitAsync, rateLimitByKey } from '@/lib/middleware'
import {
  authenticateApiKey, apiKeyHasPermission, apiPlanAllowed, apiAuthMemberCan, MEMBER_FORBIDDEN_ERROR, PLAN_NO_API_ERROR, permissionDeniedError,
} from '@/lib/api-key-auth'
import { journeyAccess, type JourneyAccess } from './plan'
import type { DB } from './server'

const ipLimiter = rateLimitAsync({ maxRequests: 300, windowMs: 60_000 })

export async function v1JourneysAuth(req: NextApiRequest, res: NextApiResponse, feature: 'journeys' | 'landing', route: string): Promise<{ db: DB; userId: string; access: JourneyAccess } | null> {
  if (handleCors(req, res)) return null
  if (!(await ipLimiter(req, res))) return null
  const auth = await authenticateApiKey(req, { allowJwt: true, route })
  if (!auth) { res.status(401).json({ error: 'Invalid API key' }); return null }
  if (!(await rateLimitByKey(res, `v1:${auth.keyId || auth.userId}`, { maxRequests: 100, windowMs: 60_000 }))) return null
  if (!(await apiPlanAllowed(auth))) { res.status(403).json(PLAN_NO_API_ERROR); return null }
  const write = !['GET', 'HEAD'].includes(String(req.method || 'GET').toUpperCase())
  const perm = write ? 'crm:write' : 'crm:read'
  if (!apiKeyHasPermission(auth, perm)) { res.status(403).json(permissionDeniedError(perm)); return null }
  if (!(await apiAuthMemberCan(auth, 'journeys', String(req.method || 'GET')))) { res.status(403).json(MEMBER_FORBIDDEN_ERROR); return null }
  const access = await journeyAccess(auth.userId).catch(() => null)
  if (!access?.[feature]) {
    res.status(403).json({ error: 'Your plan does not include this feature', code: 'plan_feature', feature: feature === 'journeys' ? 'allow_journeys' : 'allow_landing_pages', upgrade_required: true })
    return null
  }
  return { db: supabaseAdmin(), userId: auth.userId, access }
}

export const cleanPhone = (v: unknown) => String(v ?? '').replace(/[^0-9]/g, '')
