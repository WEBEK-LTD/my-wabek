// Public REST API auth for /api/v1/whatsapp-flows/* — API key (X-API-Key /
// Authorization: Bearer) or a dashboard session. GET needs contacts:read,
// sending needs `send`; team members need the 'lead_capture' section; the
// plan needs API access and allow_wa_flows.
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { handleCors, rateLimitAsync, rateLimitByKey } from '@/lib/middleware'
import {
  authenticateApiKey, apiKeyHasPermission, apiPlanAllowed, apiAuthMemberCan, MEMBER_FORBIDDEN_ERROR, PLAN_NO_API_ERROR, permissionDeniedError,
} from '@/lib/api-key-auth'
import { hasOnboardingFeature, PLAN_FEATURE_ERROR } from '@/lib/onboarding/plan'
import type { DB } from './server'

const ipLimiter = rateLimitAsync({ maxRequests: 300, windowMs: 60_000 })

export async function flowsV1Auth(req: NextApiRequest, res: NextApiResponse): Promise<{ db: DB; userId: string; actorId: string | null; apiKeyId: string | null } | null> {
  if (handleCors(req, res)) return null
  if (!(await ipLimiter(req, res))) return null
  const auth = await authenticateApiKey(req, { allowJwt: true, route: '/api/v1/whatsapp-flows' })
  if (!auth) { res.status(401).json({ error: 'Invalid API key' }); return null }
  if (!(await rateLimitByKey(res, `v1:${auth.keyId || auth.userId}`, { maxRequests: 100, windowMs: 60_000 }))) return null
  if (!(await apiPlanAllowed(auth))) { res.status(403).json(PLAN_NO_API_ERROR); return null }
  const write = !['GET', 'HEAD'].includes(String(req.method || 'GET').toUpperCase())
  const perm = write ? 'send' : 'contacts:read'
  if (!apiKeyHasPermission(auth, perm)) { res.status(403).json(permissionDeniedError(perm)); return null }
  if (!(await apiAuthMemberCan(auth, 'lead_capture', String(req.method || 'GET')))) { res.status(403).json(MEMBER_FORBIDDEN_ERROR); return null }
  if (!(await hasOnboardingFeature(auth.userId, 'allow_wa_flows'))) { res.status(403).json(PLAN_FEATURE_ERROR('allow_wa_flows')); return null }
  return { db: supabaseAdmin(), userId: auth.userId, actorId: auth.actualUserId || auth.createdBy || null, apiKeyId: auth.keyId || null }
}

/** Public shape of a flow (no builder internals). */
export function flowV1(f: { id: string; kind: string; name: string; language: string; status: string; meta_flow_id: string | null; instance_id: string | null; sends_count: number; responses_count: number; published_at: string | null; created_at: string }) {
  return {
    id: f.id, kind: f.kind, name: f.name, language: f.language, status: f.status, meta_flow_id: f.meta_flow_id,
    instance_id: f.instance_id, sends_count: f.sends_count, responses_count: f.responses_count, published_at: f.published_at, created_at: f.created_at,
  }
}
