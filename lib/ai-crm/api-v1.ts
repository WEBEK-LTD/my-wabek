// CRM AI — shared auth for the public REST API (/api/v1/ai/*).
// API key (X-API-Key / Authorization: Bearer) or a dashboard session; the key
// needs contacts:read for GET and contacts:write for writes; each endpoint
// checks its own plan feature.
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { handleCors, rateLimitAsync, rateLimitByKey } from '@/lib/middleware'
import {
  authenticateApiKey, apiKeyHasPermission, apiPlanAllowed, apiAuthMemberCan, MEMBER_FORBIDDEN_ERROR, PLAN_NO_API_ERROR, permissionDeniedError,
} from '@/lib/api-key-auth'
import { FEATURE_PLAN, type AiFeature } from './core'
import { featureOn, loadSettings, planAccess, type Access, type AiSettings, type DB } from './server'
import { getAllowedInstances } from '@/lib/inbox-access'

const ipLimiter = rateLimitAsync({ maxRequests: 300, windowMs: 60_000 })

export interface V1Ctx {
  db: DB; userId: string; access: Access; settings: AiSettings
  /** Numbers of a team member calling with their dashboard session (getAllowedInstances); null = all. */
  instances: string[] | null
}

export async function v1AiAuth(req: NextApiRequest, res: NextApiResponse, route: string, feature: AiFeature): Promise<V1Ctx | null> {
  if (handleCors(req, res)) return null
  if (!(await ipLimiter(req, res))) return null
  const auth = await authenticateApiKey(req, { allowJwt: true, route })
  if (!auth) { res.status(401).json({ error: 'Invalid API key' }); return null }
  if (!(await rateLimitByKey(res, `v1:${auth.keyId || auth.userId}`, { maxRequests: 100, windowMs: 60_000 }))) return null
  if (!(await apiPlanAllowed(auth))) { res.status(403).json(PLAN_NO_API_ERROR); return null }
  const write = !['GET', 'HEAD'].includes(String(req.method || 'GET').toUpperCase())
  const perm = write ? 'contacts:write' : 'contacts:read'
  if (!apiKeyHasPermission(auth, perm)) { res.status(403).json(permissionDeniedError(perm)); return null }
  if (!(await apiAuthMemberCan(auth, 'crm', String(req.method || 'GET')))) { res.status(403).json(MEMBER_FORBIDDEN_ERROR); return null }
  const db = supabaseAdmin()
  const [access, settings, instances] = await Promise.all([
    planAccess(auth.userId).catch(() => null), loadSettings(db, auth.userId).catch(() => null),
    getAllowedInstances(db, auth.actualUserId || auth.userId, auth.userId).catch(() => undefined),
  ])
  if (!access || !settings || instances === undefined) { res.status(503).json({ error: 'Service unavailable' }); return null }
  if (!access.features[feature]) { res.status(403).json({ error: 'Your plan does not include this AI feature', code: 'plan_feature', feature: FEATURE_PLAN[feature].flag, upgrade_required: true }); return null }
  if (!featureOn(access, settings, feature)) { res.status(409).json({ error: 'This AI feature is turned off for the account', code: 'feature_off' }); return null }
  return { db, userId: auth.userId, access, settings, instances }
}

/** Contact by id or phone (digits) of this account. */
export async function findContact(db: DB, userId: string, q: { contact_id?: unknown; phone?: unknown }): Promise<{ id: string; name: string | null; phone: string } | null> {
  if (typeof q.contact_id === 'string' && /^[0-9a-f-]{36}$/i.test(q.contact_id)) {
    const { data } = await db.from('contacts').select('id, name, phone').eq('user_id', userId).eq('id', q.contact_id).maybeSingle()
    return data as { id: string; name: string | null; phone: string } | null
  }
  const phone = String(q.phone || '').replace(/\D/g, '')
  if (phone.length < 7) return null
  const { data } = await db.from('contacts').select('id, name, phone').eq('user_id', userId).in('phone', [phone, `+${phone}`]).limit(1)
  return (data?.[0] as { id: string; name: string | null; phone: string } | undefined) || null
}
