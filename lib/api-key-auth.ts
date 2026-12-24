// API-key authentication for external integrations (/api/v1, /api/gateway,
// /api/webhooks/*, wix setup). Server-side only.
//
// Keys are accepted from headers: `X-API-Key: <key>` or
// `Authorization: Bearer <key>`. Query-string / body keys (`?api_key=`,
// `?key=`, body.api_key) are still accepted for existing WHMCS / WordPress /
// Digits / Wix-automation installs, with a deprecation warning, unless
// ALLOW_QUERY_API_KEY=0. New plugins use headers.

import { NextApiRequest } from 'next'
import { createHash } from 'crypto'
import { supabaseAdmin } from './supabase'
import { safeEqual } from './security'
import { noteAddonClient } from './addon-usage'
import { isMissingDbObject, warnMissingOnce } from './db-compat'
import { keyOfSuspendedApp } from './platform-growth/marketplace/suspended'
import type { JWTPayload, MemberArea } from './auth'

export interface ApiKeyAuth {
  userId: string
  via: 'api_key' | 'legacy_user_key' | 'jwt'
  /** api_keys.id when authenticated with a key from Settings → API Keys */
  keyId?: string
  /** api_keys.permissions; null/empty = full access (legacy keys) */
  permissions?: string[] | null
  /** api_keys.created_by (048): who created the key (a team member's id, or the owner's); null = unknown / before 048. */
  createdBy?: string | null
  /** Dashboard session of a team member (via 'jwt' only): who, and what they may do. */
  actualUserId?: string
  memberRole?: JWTPayload['memberRole']
  memberPermissions?: JWTPayload['memberPermissions']
}

/**
 * Team-member check for dashboard (JWT) calls to the integration API: a
 * member may only do through the API what their team role allows in the
 * dashboard (a viewer cannot send, a member without campaigns access cannot
 * send codes …). API-key and owner calls are not affected.
 */
export async function apiAuthMemberCan(auth: ApiKeyAuth, area: MemberArea, method: string): Promise<boolean> {
  if (auth.via !== 'jwt' || !auth.actualUserId) return true
  const { memberCan } = await import('./auth')
  return memberCan(auth, area, method)
}

export const MEMBER_FORBIDDEN_ERROR = {
  error: 'Your team role does not allow this action',
  code: 'member_forbidden',
} as const

function fromSession(p: JWTPayload): ApiKeyAuth {
  return {
    userId: p.userId, via: 'jwt',
    ...(p.actualUserId ? { actualUserId: p.actualUserId, memberRole: p.memberRole, memberPermissions: p.memberPermissions } : {}),
  }
}

/** SHA-256 hex of an API key (api_keys.key_hash, users.api_key_hash). */
export function hashApiKey(key: string): string {
  return createHash('sha256').update(key).digest('hex')
}

// ── API key permissions ───────────────────────────────────────────────────────
// Names stored in api_keys.permissions. 'contacts' (the old default) grants
// both contacts:read and contacts:write; contacts:write implies read.
// 'hooks' (crm/channels #103): manage Zapier / Make REST-hook subscriptions and read trigger samples.
export const API_KEY_PERMISSIONS = ['send', 'contacts:read', 'contacts:write', 'otp', 'crm:read', 'crm:write', 'hooks'] as const
/** Scopes that existed before the CRM: a key holding all of these keeps counting as full-scope. */
const CORE_API_KEY_PERMISSIONS = ['send', 'contacts:read', 'contacts:write', 'otp'] as const
export type ApiKeyPermission = typeof API_KEY_PERMISSIONS[number]
export const LEGACY_API_KEY_PERMISSIONS = ['contacts'] as const

export function isValidApiKeyPermission(p: unknown): boolean {
  return typeof p === 'string' &&
    ((API_KEY_PERMISSIONS as readonly string[]).includes(p) || (LEGACY_API_KEY_PERMISSIONS as readonly string[]).includes(p))
}

/** Empty / missing permissions = full access (backward compatible). */
export function apiKeyHasPermission(auth: Pick<ApiKeyAuth, 'permissions'>, needed: ApiKeyPermission): boolean {
  const perms = Array.isArray(auth.permissions) ? auth.permissions.map(String) : []
  if (!perms.length) return true
  if (perms.includes('*') || perms.includes(needed)) return true
  if (needed.startsWith('contacts:') && perms.includes('contacts')) return true
  if (needed === 'contacts:read' && perms.includes('contacts:write')) return true
  if (needed === 'crm:read' && perms.includes('crm:write')) return true
  return false
}

/**
 * A key with every permission (or the legacy empty / '*' list): the only kind
 * that may do account-level things such as linking a Wix store.
 */
export function apiKeyIsFullScope(auth: Pick<ApiKeyAuth, 'via' | 'permissions'>): boolean {
  if (auth.via === 'legacy_user_key') return true
  if (auth.via !== 'api_key') return false
  const perms = Array.isArray(auth.permissions) ? auth.permissions.map(String) : []
  if (!perms.length || perms.includes('*')) return true
  return CORE_API_KEY_PERMISSIONS.every(p => apiKeyHasPermission(auth, p))
}

/**
 * When a team member leaves, or an agency loses (part of) its access to a
 * client: deactivates the API keys they created on the owner's account and
 * removes the Wix store links they made (needs migration 048's
 * api_keys.created_by / wix_user_links.linked_by; before it, nothing can be
 * attributed and nothing is changed). Never throws: `ok` is false when a step
 * failed and a key may still work.
 */
export async function revokeMemberCreatedKeys(ownerId: string, memberId: string): Promise<{ ok: boolean; keys: number; wixLinks: number }> {
  const out = { ok: true, keys: 0, wixLinks: 0 }
  if (!ownerId || !memberId || ownerId === memberId) return out
  const db = supabaseAdmin()
  try {
    const { data, error } = await db.from('api_keys')
      .update({ is_active: false })
      .eq('user_id', ownerId).eq('created_by', memberId).eq('is_active', true)
      .select('id')
    if (error) {
      if (isMissingDbObject(error)) warnMissingOnce('api_keys.created_by (048)', error)
      else { out.ok = false; console.error('[api-key] revoking member keys failed:', error.message) }
    } else {
      out.keys = data?.length || 0
    }
    const keyIds = (data || []).map(r => r.id as string)
    const { data: links, error: lErr } = await db.from('wix_user_links')
      .delete().eq('user_id', ownerId).eq('linked_by', memberId).select('id')
    if (lErr) {
      if (isMissingDbObject(lErr)) warnMissingOnce('wix_user_links.linked_by (048)', lErr)
      else { out.ok = false; console.error('[api-key] removing member Wix links failed:', lErr.message) }
    } else {
      out.wixLinks = links?.length || 0
    }
    if (keyIds.length) {
      const { data: keyLinks, error: kErr } = await db.from('wix_user_links').delete().eq('user_id', ownerId).in('api_key_id', keyIds).select('id')
      if (kErr) { out.ok = false; console.error('[api-key] removing Wix links of keys failed:', kErr.message) }
      out.wixLinks += keyLinks?.length || 0
    }
  } catch (e) {
    out.ok = false
    console.error('[api-key] revokeMemberCreatedKeys error:', (e as Error).message)
  }
  return out
}

function headerKey(req: NextApiRequest): { key: string | null; bearer: string | null } {
  const x = req.headers['x-api-key']
  const auth = req.headers.authorization
  let bearer = typeof auth === 'string' && auth.startsWith('Bearer ') ? auth.slice(7).trim() || null : null
  // A dashboard client with no in-memory token may send "Bearer null".
  if (bearer === 'null' || bearer === 'undefined') bearer = null
  return { key: typeof x === 'string' && x.trim() ? x.trim() : null, bearer }
}

/**
 * True when the request comes from a WABEK page on this origin (not a
 * cross-site form/fetch), so the HttpOnly session cookie may authenticate it.
 */
function sameOriginRequest(req: NextApiRequest): boolean {
  const site = req.headers['sec-fetch-site']
  if (typeof site === 'string') return site === 'same-origin'
  const origin = req.headers.origin
  if (typeof origin !== 'string' || !origin) return true
  try { return new URL(origin).host === req.headers.host } catch { return false }
}

function legacyKey(req: NextApiRequest, allowBody: boolean): string | null {
  const q = req.query.api_key ?? req.query.key
  if (typeof q === 'string' && q.trim()) return q.trim()
  if (allowBody && req.body && typeof req.body === 'object') {
    const b = (req.body as Record<string, unknown>).api_key
    if (typeof b === 'string' && b.trim()) return b.trim()
  }
  return null
}

export function queryApiKeyAllowed(): boolean {
  return process.env.ALLOW_QUERY_API_KEY !== '0'
}

let _userKeyHashMissing = false

/** The team member or agency that made the key is suspended: it rests until they are active again. */
async function creatorSuspended(ownerId: string, personId: string): Promise<boolean> {
  const db = supabaseAdmin()
  const [{ data: rows }, { data: person }] = await Promise.all([
    db.from('team_members').select('status').eq('owner_id', ownerId).eq('user_id', personId),
    db.from('users').select('is_active').eq('id', personId).maybeSingle(),
  ])
  const statuses = (rows || []).map(r => r.status)
  return person?.is_active === false || (statuses.includes('suspended') && !statuses.includes('active'))
}

/**
 * Look up an API key: api_keys.key_hash (sha256), then the account default
 * key — users.api_key_hash (rotated keys), then the legacy plaintext
 * users.api_key (never rotated). Suspended accounts never authenticate, nor
 * do the keys of a suspended team member or of a suspended marketplace app.
 */
export async function lookupApiKey(apiKey: string): Promise<ApiKeyAuth | null> {
  if (!apiKey || apiKey.length > 256) return null
  const db = supabaseAdmin()
  const keyHash = hashApiKey(apiKey)

  let { data: rows, error: keyErr } = await db
    .from('api_keys')
    .select('id, user_id, permissions, created_by')
    .eq('key_hash', keyHash)
    .eq('is_active', true)
    .limit(1)
  if (keyErr && isMissingDbObject(keyErr)) {
    warnMissingOnce('api_keys.created_by (048)', keyErr)
    ;({ data: rows } = await db.from('api_keys').select('id, user_id, permissions')
      .eq('key_hash', keyHash).eq('is_active', true).limit(1) as unknown as { data: typeof rows; error: typeof keyErr })
  }
  const keyRecord = rows?.[0] as { id: string; user_id: string; permissions?: unknown; created_by?: string | null } | undefined
  if (keyRecord?.user_id) {
    // A suspended account's keys stop working (same rule as sessions and
    // the legacy key below).
    const creator = keyRecord.created_by
    const [{ data: owner }, resting, ofSuspendedApp] = await Promise.all([
      db.from('users').select('is_active').eq('id', keyRecord.user_id).maybeSingle(),
      creator && creator !== keyRecord.user_id ? creatorSuspended(keyRecord.user_id, creator) : false,
      keyOfSuspendedApp(keyRecord.id),
    ])
    if (!owner || owner.is_active === false || resting || ofSuspendedApp) return null
    db.from('api_keys').update({ last_used_at: new Date().toISOString() }).eq('id', keyRecord.id).then(() => {}, () => {})
    return {
      userId: keyRecord.user_id, via: 'api_key', keyId: keyRecord.id,
      permissions: Array.isArray(keyRecord.permissions) ? keyRecord.permissions : null,
      createdBy: keyRecord.created_by ?? null,
    }
  }

  // The account's default key, stored hashed once rotated (migration 042).
  if (!_userKeyHashMissing) {
    const { data: hashed, error: hashErr } = await db
      .from('users')
      .select('id, is_active')
      .eq('api_key_hash', keyHash)
      .limit(1)
    if (hashErr) {
      if (isMissingDbObject(hashErr)) { _userKeyHashMissing = true; warnMissingOnce('users.api_key_hash', hashErr) }
    } else if (hashed?.[0]?.id) {
      return hashed[0].is_active === false ? null : { userId: hashed[0].id, via: 'legacy_user_key' }
    }
  }

  // Never-rotated default key, still in plaintext in users.api_key. A rotated
  // or disabled key leaves a placeholder there that contains ':' — real keys
  // never do, so a placeholder can never be used as a key.
  if (apiKey.includes(':')) return null
  // The value is re-checked in constant time after the lookup.
  const { data: users } = await db
    .from('users')
    .select('id, api_key')
    .eq('api_key', apiKey)
    .eq('is_active', true)
    .limit(1)
  const u = users?.[0]
  if (u?.id && safeEqual(String(u.api_key || ''), apiKey)) return { userId: u.id, via: 'legacy_user_key' }
  return null
}

/**
 * Authenticate an integration request.
 * - allowJwt: a valid WABEK session JWT in `Authorization: Bearer` is accepted (dashboard calls),
 *   and, when no key/bearer is sent at all, the same-origin session cookie.
 * - allowBody: also read `api_key` from the body (legacy, gated like the query string).
 */
export async function authenticateApiKey(
  req: NextApiRequest,
  opts: { allowJwt?: boolean; allowBody?: boolean; route?: string } = {}
): Promise<ApiKeyAuth | null> {
  const { key, bearer } = headerKey(req)

  if (bearer && opts.allowJwt && bearer.split('.').length === 3) {
    // Full session check (suspended users, revoked token_version, team
    // membership → owner's account) — same rules as requireAuth.
    const { getAuthUser } = await import('./auth')
    const r = await getAuthUser(req)
    if (r.ok) return fromSession(r.payload)
    return null
  }

  const headerCandidate = key || bearer
  if (headerCandidate) return withAddonUsage(req, await apiKeyIpGate(req, await lookupApiKey(headerCandidate)))

  const legacy = legacyKey(req, !!opts.allowBody)
  if (!legacy) {
    // Dashboard calls after a reload carry only the HttpOnly session cookie.
    if (opts.allowJwt && req.cookies?.['wabek_token'] && sameOriginRequest(req)) {
      const { getAuthUser } = await import('./auth')
      const r = await getAuthUser(req)
      if (r.ok) return fromSession(r.payload)
    }
    return null
  }
  if (!queryApiKeyAllowed()) return null
  console.warn(`[api-key] DEPRECATED: API key sent in the query string/body on ${opts.route || req.url?.split('?')[0]} — send it in the X-API-Key header instead`)
  return withAddonUsage(req, await apiKeyIpGate(req, await lookupApiKey(legacy)))
}

/**
 * Account IP allow-list applied to API keys (governance #101): only when the
 * owner turned the list on AND chose to apply it to the API. Otherwise (the
 * default) the key works from anywhere, as before.
 */
export async function apiKeyIpGate(req: NextApiRequest, auth: ApiKeyAuth | null): Promise<ApiKeyAuth | null> {
  if (!auth) return null
  try {
    const { apiIpAllowed } = await import('./governance/guard')
    return (await apiIpAllowed(req, auth.userId)) ? auth : null
  } catch {
    return auth
  }
}

/** Records X-WABEK-Client (WordPress / WHMCS add-on version) for key-authenticated calls. */
function withAddonUsage(req: NextApiRequest, auth: ApiKeyAuth | null): ApiKeyAuth | null {
  if (auth) noteAddonClient(req, auth.userId)
  return auth
}

const _apiLogAt = new Map<string, number>()

/**
 * Plan gate for the integration API (/api/v1, /api/gateway): the account's
 * plan must have `allow_api_access`. Platform admins and dashboard (JWT)
 * calls are not gated. Only enforced with API_ACCESS_MODE=enforce; the
 * default is log-only (rollout switch).
 */
export async function apiPlanAllowed(auth: ApiKeyAuth): Promise<boolean> {
  if (auth.via === 'jwt') return true
  const db = supabaseAdmin()
  try {
    const { data } = await db.from('users').select('role').eq('id', auth.userId).maybeSingle()
    if (data?.role === 'admin') return true
  } catch { /* fall through to the plan check */ }
  const { checkPlanFeature } = await import('./middleware')
  const ok = await checkPlanFeature(auth.userId, 'allow_api_access')
  // Rollout switch: LOG-ONLY unless API_ACCESS_MODE=enforce, so existing
  // integrations (WordPress / WHMCS plugins, Zapier, custom code) keep working
  // on the day this ships.
  if (!ok && process.env.API_ACCESS_MODE !== 'enforce') {
    const now = Date.now()
    if ((_apiLogAt.get(auth.userId) || 0) < now - 60 * 60 * 1000) {
      _apiLogAt.set(auth.userId, now)
      if (_apiLogAt.size > 5000) _apiLogAt.clear()
      console.warn(`[api-key] user ${auth.userId} has no allow_api_access on its plan — not blocking (API_ACCESS_MODE is not 'enforce')`)
    }
    return true
  }
  return ok
}

export const PLAN_NO_API_ERROR = {
  error: 'Your plan does not include API access. Upgrade your plan to use the WABEK API.',
  code: 'plan_no_api',
  upgrade_required: true,
} as const

export function permissionDeniedError(perm: ApiKeyPermission) {
  return {
    error: `This API key does not have the "${perm}" permission`,
    code: 'permission_denied',
    required: perm,
  }
}
