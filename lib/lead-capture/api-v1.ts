// Lead forms — shared auth for the public REST API (/api/v1/lead-forms/*).
// API key (X-API-Key / Authorization: Bearer) or a dashboard session; the key
// needs contacts:read for GET and contacts:write for POST (submissions create
// contacts); the plan needs allow_lead_forms.
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { handleCors, rateLimitAsync, rateLimitByKey } from '@/lib/middleware'
import {
  authenticateApiKey, apiKeyHasPermission, apiPlanAllowed, apiAuthMemberCan, MEMBER_FORBIDDEN_ERROR, PLAN_NO_API_ERROR, permissionDeniedError,
} from '@/lib/api-key-auth'
import { getOnboardingPlan, PLAN_FEATURE_ERROR, type OnboardingPlan } from '@/lib/onboarding/plan'
import { PUBLIC_ID_RE, isUuid } from './core'
import { check, type DB, type FormRow } from './server'
import type { ApiKeyAuth } from '@/lib/api-key-auth'

const ipLimiter = rateLimitAsync({ maxRequests: 300, windowMs: 60_000 })

export async function v1Auth(req: NextApiRequest, res: NextApiResponse): Promise<{ db: DB; userId: string; auth: ApiKeyAuth; plan: OnboardingPlan } | null> {
  if (handleCors(req, res)) return null
  if (!(await ipLimiter(req, res))) return null
  const auth = await authenticateApiKey(req, { allowJwt: true, route: '/api/v1/lead-forms' })
  if (!auth) { res.status(401).json({ error: 'Invalid API key' }); return null }
  if (!(await rateLimitByKey(res, `v1:${auth.keyId || auth.userId}`, { maxRequests: 100, windowMs: 60_000 }))) return null
  if (!(await apiPlanAllowed(auth))) { res.status(403).json(PLAN_NO_API_ERROR); return null }
  const write = !['GET', 'HEAD'].includes(String(req.method || 'GET').toUpperCase())
  const perm = write ? 'contacts:write' : 'contacts:read'
  if (!apiKeyHasPermission(auth, perm)) { res.status(403).json(permissionDeniedError(perm)); return null }
  if (!(await apiAuthMemberCan(auth, 'lead_capture', String(req.method || 'GET')))) { res.status(403).json(MEMBER_FORBIDDEN_ERROR); return null }
  const plan = await getOnboardingPlan(auth.userId).catch(() => null)
  if (!plan) { res.status(503).json({ error: 'Could not check your plan, please try again.', code: 'plan_unavailable' }); return null }
  if (!plan.features.allow_lead_forms) { res.status(403).json(PLAN_FEATURE_ERROR('allow_lead_forms')); return null }
  return { db: supabaseAdmin(), userId: auth.userId, auth, plan }
}

/** A form of this account by its id or its public id. */
export async function v1Form(db: DB, userId: string, id: unknown): Promise<FormRow | null> {
  const s = String(id || '')
  if (isUuid(s)) return check(await db.from('lead_forms').select('*').eq('id', s).eq('user_id', userId).maybeSingle()) as FormRow | null
  if (PUBLIC_ID_RE.test(s)) return check(await db.from('lead_forms').select('*').eq('public_id', s).eq('user_id', userId).maybeSingle()) as FormRow | null
  return null
}
