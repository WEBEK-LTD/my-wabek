// Email marketing — shared auth and helpers for the public REST API
// (/api/v1/email-marketing/*). Same rules as lib/channels/v1.ts: X-API-Key (or
// a dashboard session), per-IP then per-key rate limits, the API plan gate,
// the key's permission, the team member's Email marketing section, then the
// plan's allow_email_marketing. Pure parsing lives in ./api-v1-core.ts.
import type { NextApiRequest, NextApiResponse } from 'next'
import { handleCors, rateLimitAsync, rateLimitByKey } from '@/lib/middleware'
import {
  authenticateApiKey, apiKeyHasPermission, apiPlanAllowed, apiAuthMemberCan, permissionDeniedError,
  PLAN_NO_API_ERROR, MEMBER_FORBIDDEN_ERROR, type ApiKeyAuth, type ApiKeyPermission,
} from '@/lib/api-key-auth'
import { getChPlan, PLAN_FEATURE_ERROR, type ChPlan } from '@/lib/channels/plan'
import { supabaseAdmin } from '@/lib/supabase'
import { isMissingDbObject } from '@/lib/db-compat'
import { type MemberRef } from './api-v1-core'
import type { DB } from './server'

const ipLimiter = rateLimitAsync({ maxRequests: 300, windowMs: 60 * 1000 })
const KEY_LIMIT = { maxRequests: 100, windowMs: 60 * 1000 }

export interface V1EmailCtx { auth: ApiKeyAuth; db: DB; ownerId: string; actorId: string; plan: ChPlan; body: Record<string, unknown> }

/** Writes the 401/403/405/429/503 response itself and returns null when refused. */
export async function v1EmailMarketing(
  req: NextApiRequest, res: NextApiResponse,
  opts: { methods: string[]; permission: (method: string) => ApiKeyPermission },
): Promise<V1EmailCtx | null> {
  if (handleCors(req, res)) return null
  const method = String(req.method || 'GET').toUpperCase()
  if (!opts.methods.includes(method)) { res.setHeader('Allow', opts.methods.join(', ')); res.status(405).json({ error: 'Method not allowed' }); return null }
  if (!(await ipLimiter(req, res))) return null
  const auth = await authenticateApiKey(req, { allowJwt: true, route: req.url?.split('?')[0] })
  if (!auth) { res.status(401).json({ error: 'Invalid API key' }); return null }
  if (!(await rateLimitByKey(res, `v1:${auth.keyId || auth.userId}`, KEY_LIMIT))) return null
  if (!(await apiPlanAllowed(auth))) { res.status(403).json(PLAN_NO_API_ERROR); return null }
  const perm = opts.permission(method)
  if (!apiKeyHasPermission(auth, perm)) { res.status(403).json(permissionDeniedError(perm)); return null }
  if (!(await apiAuthMemberCan(auth, 'email_marketing', method))) { res.status(403).json({ ...MEMBER_FORBIDDEN_ERROR, role: auth.memberRole || 'viewer' }); return null }
  let plan: ChPlan
  try { plan = await getChPlan(auth.userId) } catch { res.status(503).json({ error: 'Could not check your plan, please try again.', code: 'plan_unavailable' }); return null }
  if (!plan.features.allow_email_marketing) { res.status(403).json(PLAN_FEATURE_ERROR('allow_email_marketing')); return null }
  let body: Record<string, unknown> = req.body as Record<string, unknown>
  if (typeof body === 'string') { try { body = JSON.parse(body) } catch { body = {} } }
  if (!body || typeof body !== 'object' || Array.isArray(body)) body = {}
  return { auth, db: supabaseAdmin(), ownerId: auth.userId, actorId: auth.actualUserId || auth.userId, plan, body }
}

/** GET → contacts:read, writes → contacts:write. */
export const readWrite = (method: string): ApiKeyPermission => (method === 'GET' ? 'contacts:read' : 'contacts:write')

/** Uniform DB error: 503 not_migrated for a missing table / column, 500 otherwise. */
export function v1DbError(res: NextApiResponse, e: unknown, where: string) {
  if (isMissingDbObject(e as { code?: string; message?: string })) {
    return res.status(503).json({ error: 'This feature is not set up on this server yet', code: 'not_migrated' })
  }
  console.error(`[v1 email-marketing] ${where}:`, (e as Error)?.message || e)
  return res.status(500).json({ error: 'Internal error' })
}

export interface MemberContact { id: string; name: string | null; email: string | null; phone: string; tags: string[]; opted_out: boolean; is_blocked: boolean }
const CONTACT_COLS = 'id, name, email, phone, tags, opted_out, is_blocked'

/** The account's contact for a member reference (by id, email or phone). */
export async function findMemberContact(db: DB, ownerId: string, ref: MemberRef): Promise<MemberContact | null> {
  let q = db.from('contacts').select(CONTACT_COLS).eq('user_id', ownerId)
  if ('contact_id' in ref) q = q.eq('id', ref.contact_id)
  else if ('email' in ref) q = q.ilike('email', ref.email.replace(/[\\%_]/g, c => `\\${c}`))
  else q = q.in('phone', [ref.phone, `+${ref.phone}`])
  const { data, error } = await q.order('created_at', { ascending: true }).limit(1)
  if (error) throw error
  const r = data?.[0] as MemberContact | undefined
  return r ? { ...r, tags: Array.isArray(r.tags) ? r.tags : [] } : null
}

/**
 * Records a single API send (email_mkt_single_sends, migration 332) so it
 * counts toward the monthly max_email_sends_month allowance (sentThisMonth).
 */
export async function recordApiSend(db: DB, p: {
  ownerId: string; email: string; name: string | null; contactId: string | null; providerMessageId: string | null
  subject?: string | null; apiKeyId?: string | null
}): Promise<string | null> {
  const { data, error } = await db.from('email_mkt_single_sends').insert({
    user_id: p.ownerId, contact_id: p.contactId, email: p.email, subject: p.subject ? p.subject.slice(0, 300) : null,
    source: 'api', api_key_id: p.apiKeyId || null, provider_message_id: p.providerMessageId,
    status: 'sent', sent_at: new Date().toISOString(),
  }).select('id').single()
  if (error) throw error
  return (data?.id as string) || null
}
