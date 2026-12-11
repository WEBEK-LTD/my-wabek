// WhatsApp groups — shared auth for the public REST API (/api/v1/wa-groups/*).
// Same rules as lib/channels/v1.ts: X-API-Key (or a dashboard session), per-IP
// then per-key rate limits, the API plan gate, the key's permission, the team
// member's Channels section (and their allowed numbers), then the plan's
// allow_wa_groups. Pure parsing lives in ./api-v1-core.ts.
import type { NextApiRequest, NextApiResponse } from 'next'
import { handleCors, rateLimitAsync, rateLimitByKey } from '@/lib/middleware'
import {
  authenticateApiKey, apiKeyHasPermission, apiPlanAllowed, apiAuthMemberCan, permissionDeniedError,
  PLAN_NO_API_ERROR, MEMBER_FORBIDDEN_ERROR, type ApiKeyAuth, type ApiKeyPermission,
} from '@/lib/api-key-auth'
import { getChPlan, PLAN_FEATURE_ERROR } from '@/lib/channels/plan'
import { supabaseAdmin } from '@/lib/supabase'
import { isMissingDbObject } from '@/lib/db-compat'
import { GROUP_COLS, UUID_RE } from './api'
import { usableInstance, type DB, type GroupRow } from './server'

const ipLimiter = rateLimitAsync({ maxRequests: 300, windowMs: 60 * 1000 })
const KEY_LIMIT = { maxRequests: 100, windowMs: 60 * 1000 }

export interface V1GroupsCtx { auth: ApiKeyAuth; db: DB; ownerId: string; actorId: string; body: Record<string, unknown> }

/** Writes the 401/403/405/429/503 response itself and returns null when refused. */
export async function v1WaGroups(req: NextApiRequest, res: NextApiResponse, opts: { permission: ApiKeyPermission; methods: string[] }): Promise<V1GroupsCtx | null> {
  if (handleCors(req, res)) return null
  const method = String(req.method || 'GET').toUpperCase()
  if (!opts.methods.includes(method)) { res.setHeader('Allow', opts.methods.join(', ')); res.status(405).json({ error: 'Method not allowed' }); return null }
  if (!(await ipLimiter(req, res))) return null
  const auth = await authenticateApiKey(req, { allowJwt: true, route: req.url?.split('?')[0] })
  if (!auth) { res.status(401).json({ error: 'Invalid API key' }); return null }
  if (!(await rateLimitByKey(res, `v1:${auth.keyId || auth.userId}`, KEY_LIMIT))) return null
  if (!(await apiPlanAllowed(auth))) { res.status(403).json(PLAN_NO_API_ERROR); return null }
  if (!apiKeyHasPermission(auth, opts.permission)) { res.status(403).json(permissionDeniedError(opts.permission)); return null }
  if (!(await apiAuthMemberCan(auth, 'channels', method))) { res.status(403).json({ ...MEMBER_FORBIDDEN_ERROR, role: auth.memberRole || 'viewer' }); return null }
  try {
    if (!(await getChPlan(auth.userId)).features.allow_wa_groups) { res.status(403).json(PLAN_FEATURE_ERROR('allow_wa_groups')); return null }
  } catch { res.status(503).json({ error: 'Could not check your plan, please try again.', code: 'plan_unavailable' }); return null }
  let body: Record<string, unknown> = req.body as Record<string, unknown>
  if (typeof body === 'string') { try { body = JSON.parse(body) } catch { body = {} } }
  if (!body || typeof body !== 'object' || Array.isArray(body)) body = {}
  return { auth, db: supabaseAdmin(), ownerId: auth.userId, actorId: auth.actualUserId || auth.userId, body }
}

/** Uniform DB error: 503 not_migrated for a missing table / column, 500 otherwise. */
export function v1GroupsDbError(res: NextApiResponse, e: unknown, where: string) {
  if (isMissingDbObject(e as { code?: string; message?: string })) {
    return res.status(503).json({ error: 'This feature is not set up on this server yet', code: 'not_migrated' })
  }
  console.error(`[v1 wa-groups] ${where}:`, (e as Error)?.message || e)
  return res.status(500).json({ error: 'Internal error' })
}

/**
 * A group of the account on a number the caller may use (same rule as the
 * dashboard's lib/wa-groups/api.ts loadGroup); writes 400 / 404 itself.
 */
export async function v1LoadGroup(ctx: V1GroupsCtx, res: NextApiResponse, id: unknown): Promise<(GroupRow & Record<string, unknown>) | null> {
  if (typeof id !== 'string' || !UUID_RE.test(id)) { res.status(400).json({ error: 'Invalid group id', code: 'invalid_id' }); return null }
  const { data, error } = await ctx.db.from('wa_groups').select(GROUP_COLS).eq('id', id).eq('user_id', ctx.ownerId).maybeSingle()
  if (error) { v1GroupsDbError(res, error, 'load group'); return null }
  if (!data || !(await usableInstance(ctx.db, ctx.ownerId, ctx.actorId, data.instance_id))) { res.status(404).json({ error: 'Group not found', code: 'not_found' }); return null }
  return data as unknown as GroupRow & Record<string, unknown>
}
