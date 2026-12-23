// Public API — undo one contact import batch (#130).
//   POST /api/v1/imports/{id}/rollback   (contacts:write)
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { getUserPlan, handleCors, logAction, rateLimitAsync, rateLimitByKey } from '@/lib/middleware'
import { authenticateApiKey, apiAuthMemberCan, apiKeyHasPermission, apiPlanAllowed, MEMBER_FORBIDDEN_ERROR, PLAN_NO_API_ERROR, permissionDeniedError } from '@/lib/api-key-auth'
import { rollbackImport } from '@/lib/integrations/import-server'
import { apiRecordAccess } from '@/lib/governance/scope'

export const config = { maxDuration: 26 }

const ipLimiter = rateLimitAsync({ maxRequests: 300, windowMs: 60 * 1000 })

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (handleCors(req, res)) return
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (!(await ipLimiter(req, res))) return
  const auth = await authenticateApiKey(req, { allowJwt: true, route: '/api/v1/imports' })
  if (!auth) return res.status(401).json({ error: 'Invalid API key', code: 'unauthorized' })
  if (!(await rateLimitByKey(res, `v1:${auth.keyId || auth.userId}`, { maxRequests: 30, windowMs: 60 * 1000 }))) return
  if (!(await apiPlanAllowed(auth))) return res.status(403).json(PLAN_NO_API_ERROR)
  if (!apiKeyHasPermission(auth, 'contacts:write')) return res.status(403).json(permissionDeniedError('contacts:write'))
  if (!(await apiAuthMemberCan(auth, 'contacts', 'POST'))) return res.status(403).json(MEMBER_FORBIDDEN_ERROR)
  const plan = await getUserPlan(auth.userId)
  if (plan && plan.allow_contact_import === false) return res.status(403).json({ error: 'Your plan does not include contact import', code: 'plan_feature_required', feature: 'allow_contact_import' })
  const id = String(req.query.id || '')
  if (!/^[0-9a-f-]{36}$/i.test(id)) return res.status(400).json({ error: 'Invalid id', code: 'invalid_input' })
  try {
    const r = await rollbackImport(supabaseAdmin(), auth.userId, id, auth.actualUserId || auth.createdBy || auth.userId, { access: await apiRecordAccess(auth) })
    if (r.done) await logAction({ userId: auth.actualUserId || auth.userId, action: 'contacts_import_rolled_back', resource: 'contacts', details: { job_id: id, via: 'api', ...r } })
    return res.status(200).json({ data: r })
  } catch (e) {
    const err = e as { status?: number; code?: string; message?: string }
    if (err.status === 404 || err.status === 409) return res.status(err.status).json({ error: err.message, code: err.code })
    console.error('[v1 imports] rollback:', err?.message || e)
    return res.status(500).json({ error: 'Something went wrong', code: 'server_error' })
  }
}
