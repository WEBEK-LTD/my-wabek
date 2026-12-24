import { SignJWT, jwtVerify } from 'jose'
import { agencyPermissions, effectivePermissions, levelAllows, type PermGroup, type PermissionMap } from './team-permissions'
import { NextApiRequest, NextApiResponse } from 'next'
import bcrypt from 'bcryptjs'
import { randomBytes, createHash } from 'crypto'
import { getJwtSecret, requireJwtSecret } from './security'
import { isMissingDbObject, warnMissingOnce } from './db-compat'
import {
  readImpersonation, impersonationBlock, blockedError, webOnlyError, pickLang, isWriteMethod,
  IMP_MAX_MS, type Impersonation, type ImpersonationClaims,
} from './impersonation/policy'

// The signing key is resolved lazily so `next build` does not crash when the
// env is not present at build time. Resolution: JWT_SECRET →
// SUPABASE_JWT_SECRET → SUPABASE_JWT_SECRET_KEY (same as the previous code, so
// existing sessions stay valid). There is NO hard-coded fallback: with none of
// them set every sign/verify fails closed.
let _jwtKey: Uint8Array | null = null
function jwtKey(): Uint8Array {
  if (!_jwtKey) _jwtKey = new TextEncoder().encode(requireJwtSecret())
  return _jwtKey
}

export function isJwtConfigured(): boolean {
  return !!getJwtSecret()
}

/** The one answer (HTTP 403) for the owner and the team of a suspended or deleted account, on requests and at sign-in. */
export const ACCOUNT_SUSPENDED_ERROR = { error: 'Account suspended', code: 'account_suspended' } as const
/** The answer (HTTP 403) for a team member whose place in the team is suspended or gone. */
export const TEAM_ACCESS_ENDED_ERROR = { error: 'Team access revoked', code: 'team_access_revoked' } as const

// Supabase signs its own access/anon/service tokens with SUPABASE_JWT_SECRET,
// which may be our signing key (fallback above). Those tokens must never be
// accepted as a WABEK session.
const SUPABASE_ROLES = new Set(['anon', 'authenticated', 'service_role', 'supabase_admin'])

export type MemberRole = 'admin' | 'agent' | 'viewer'

export interface JWTPayload {
  userId: string
  actualUserId?: string  // set when user is a sub-account (team member)
  email: string
  role: 'user' | 'admin'
  memberRole?: MemberRole // team_members.role when the caller is a team member
  memberPermissions?: PermissionMap // effective per-section levels (team members only)
  tv?: number             // token_version at issue time (missing = 0)
  sid?: string            // auth_sessions.id (migration 240); missing on older tokens
  ws?: string             // agency mode: the client workspace (account owner id) this session works in
  // Support access (admin "Log in as user", lib/impersonation): set only on
  // the session token of a support session.
  imp?: string            // the admin's user id
  imp_reason?: string
  imp_id?: string         // impersonation_sessions.id
  imp_start?: number      // unix seconds — the 4 h cap counts from here
  /** On the auth result only (never signed): the admin acting in this account. */
  impersonatedBy?: string
  /** On the auth result only: the parsed support session. */
  impersonation?: Impersonation
  iat?: number
  exp?: number
}

const SESSION_MAX_AGE = 7 * 24 * 60 * 60

/**
 * `opts.expiresAt` (ms) replaces the 7-day lifetime — used by support
 * sessions (60 minutes, lib/impersonation/server.ts).
 */
export async function signToken(payload: JWTPayload, opts: { expiresAt?: number } = {}): Promise<string> {
  const claims: Record<string, unknown> = {
    userId: payload.userId,
    email: payload.email,
    role: payload.role,
    tv: typeof payload.tv === 'number' ? payload.tv : 0,
  }
  // Governance (#101 / #105): only present when set, so older tokens are unchanged.
  if (typeof payload.sid === 'string' && payload.sid) claims.sid = payload.sid
  if (typeof payload.ws === 'string' && payload.ws) claims.ws = payload.ws
  if (typeof payload.imp === 'string' && payload.imp) {
    const imp: ImpersonationClaims = { imp: payload.imp, imp_reason: String(payload.imp_reason || ''), imp_id: String(payload.imp_id || ''), imp_start: Number(payload.imp_start) }
    Object.assign(claims, imp)
    // A support session never runs in an agency workspace and never lives 7 days.
    delete claims.ws
    if (!opts.expiresAt) throw new Error('signToken: a support session needs an explicit expiry')
  }
  return new SignJWT(claims)
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime(opts.expiresAt ? Math.floor(opts.expiresAt / 1000) : '7d')
    .sign(jwtKey())
}

export async function verifyToken(token: string, opts: { allowExpiredSupportSession?: boolean } = {}): Promise<JWTPayload | null> {
  try {
    // allowExpiredSupportSession: leaving a support session works after it
    // expired (so the admin is returned cleanly). Only honoured for tokens
    // that carry `imp`, and never more than the 4 h cap past expiry.
    const { payload } = await jwtVerify(token, jwtKey(), {
      algorithms: ['HS256'],
      ...(opts.allowExpiredSupportSession ? { clockTolerance: Math.ceil(IMP_MAX_MS / 1000) } : {}),
    })
    if (opts.allowExpiredSupportSession && payload.imp === undefined) {
      if (typeof payload.exp === 'number' && payload.exp * 1000 < Date.now()) return null
    }
    if (typeof payload.userId !== 'string' || !payload.userId) return null
    if (typeof payload.role === 'string' && SUPABASE_ROLES.has(payload.role)) return null
    if (payload.iss === 'supabase' || (typeof payload.iss === 'string' && /supabase/i.test(payload.iss))) return null
    return payload as unknown as JWTPayload
  } catch {
    return null
  }
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 12)
}

// A valid cost-12 bcrypt hash of a random throwaway string. Used so that a
// login for a non-existent user (or an OAuth-only user without a password)
// costs the same as a real comparison — no timing oracle.
const DUMMY_HASH = '$2a$12$nN0.JxEmJ8neFHgcfXEpX.wnjpWuRWj0./TttE8E22MH6hMI2CFz.'

/**
 * Did this person ever choose a password? Accounts made by Google, Facebook, a link or Wix
 * hold '' or a filler (a random id, "!wix-…") that no password matches: they are asked to
 * set one, never for "the current one".
 */
export function hasPassword(hash: string | null | undefined): boolean {
  return typeof hash === 'string' && /^\$2[aby]\$\d{2}\$.{53}$/.test(hash)
}

export async function comparePassword(password: string, hash: string | null | undefined): Promise<boolean> {
  const usable = hasPassword(hash)
  try {
    const ok = await bcrypt.compare(String(password ?? ''), usable ? (hash as string) : DUMMY_HASH)
    return usable && ok
  } catch {
    return false
  }
}

export function getTokenFromRequest(req: NextApiRequest): string | null {
  const authHeader = req.headers.authorization
  if (authHeader?.startsWith('Bearer ')) {
    const bearer = authHeader.slice(7).trim()
    // A client with no in-memory token may still send "Bearer null"; fall
    // back to the HttpOnly session cookie in that case.
    if (bearer && bearer !== 'null' && bearer !== 'undefined') return bearer
  }
  const cookie = req.cookies?.['wabek_token']
  return cookie || null
}

/** Whether the session token came from an Authorization header (app / API client) rather than the cookie. */
function tokenFromBearer(req: NextApiRequest): boolean {
  const h = req.headers?.authorization
  if (!h?.startsWith('Bearer ')) return false
  const b = h.slice(7).trim()
  return !!b && b !== 'null' && b !== 'undefined'
}

// ── Session helpers ───────────────────────────────────────────────────────────
export function sessionCookie(token: string): string {
  return `wabek_token=${token}; HttpOnly; Path=/; Max-Age=${SESSION_MAX_AGE}; SameSite=Lax${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`
}

/** Add a Set-Cookie header without dropping cookies already set on this response. */
export function appendSetCookie(res: NextApiResponse, cookie: string): void {
  const prev = res.getHeader('Set-Cookie')
  const list = Array.isArray(prev) ? prev.map(String) : prev ? [String(prev)] : []
  // One value per cookie name: a later write replaces an earlier one.
  const name = cookie.split('=')[0]
  res.setHeader('Set-Cookie', [...list.filter(c => c.split('=')[0] !== name), cookie])
}

/**
 * Sign a token for a DB user row, set the httpOnly cookie, and return the token.
 * `opts.req` / `opts.method` describe the sign-in for the session list
 * (Settings → Security); `opts.ws` starts the session in a client workspace
 * (agency mode, lib/governance/workspaces.ts).
 */
export async function issueSession(
  res: NextApiResponse,
  user: { id: string; email: string; role: string; token_version?: number | null; sub_account_of?: string | null },
  opts: { req?: NextApiRequest; method?: string; ws?: string | null } = {}
): Promise<string> {
  let sid: string | null = null
  try {
    const { createSession } = await import('./governance/sessions')
    sid = await createSession({ userId: user.id, accountId: user.sub_account_of || opts.ws || user.id, method: opts.method, req: opts.req })
  } catch { /* no session row → a token without sid (previous behaviour) */ }
  const token = await signToken({
    userId: user.id,
    email: user.email,
    role: user.role === 'admin' ? 'admin' : 'user',
    tv: typeof user.token_version === 'number' ? user.token_version : 0,
    ...(sid ? { sid } : {}),
    ...(opts.ws ? { ws: opts.ws } : {}),
  })
  appendSetCookie(res, sessionCookie(token))
  // Lets the SPA swap its stored bearer token when a session is rotated.
  res.setHeader('X-Session-Token', token)
  return token
}

/** Invalidate every outstanding token of a user. Returns the new version. */
export async function bumpTokenVersion(userId: string): Promise<number | null> {
  const { supabaseAdmin } = await import('./supabase')
  const db = supabaseAdmin()
  // Every listed session (Settings → Security) ends with the version bump.
  try {
    const { revokeAllSessionsQuietly } = await import('./governance/sessions')
    await revokeAllSessionsQuietly(userId, userId)
    // So do the notifications on the phones that were signed in.
    const { forgetPushTokens } = await import('./push-tokens')
    await forgetPushTokens({ personId: userId })
  } catch { /* best effort */ }
  try {
    const { data, error } = await db.rpc('bump_token_version', { p_user_id: userId })
    if (!error && typeof data === 'number') return data
  } catch { /* fall through */ }
  try {
    const { data: u } = await db.from('users').select('token_version').eq('id', userId).maybeSingle()
    const next = ((u as { token_version?: number } | null)?.token_version || 0) + 1
    const { error } = await db.from('users').update({ token_version: next }).eq('id', userId)
    if (error) {
      // Migration 027 not applied: no revocation possible yet (old behaviour).
      if (isMissingDbObject(error)) warnMissingOnce('users.token_version (session revocation)', error)
      else console.error('[auth] bumpTokenVersion failed:', error.message)
      return null
    }
    return next
  } catch (e) {
    console.error('[auth] bumpTokenVersion error:', e)
    return null
  }
}

// ── Per-request authentication ────────────────────────────────────────────────
type AuthResult =
  | { ok: true; payload: JWTPayload }
  | { ok: false; status: number; error: string; code?: string }

interface UserRow {
  id: string
  email: string
  role: string
  is_active: boolean | null
  sub_account_of: string | null
  token_version?: number | null
}

async function loadUserRow(id: string): Promise<{ row: UserRow | null; failed: boolean }> {
  const { supabaseAdmin } = await import('./supabase')
  const db = supabaseAdmin()
  let { data, error } = await db.from('users')
    .select('id, email, role, is_active, sub_account_of, token_version')
    .eq('id', id).maybeSingle()
  if (error && (isMissingDbObject(error) || /token_version/i.test(error.message || ''))) {
    warnMissingOnce('users.token_version', error)
    // Migration 027 not applied yet → every token is version 0.
    ;({ data, error } = await db.from('users')
      .select('id, email, role, is_active, sub_account_of')
      .eq('id', id).maybeSingle())
  }
  if (error) {
    console.error('[auth] user lookup failed:', error.message)
    return { row: null, failed: true }
  }
  return { row: (data as UserRow | null) || null, failed: false }
}

/**
 * Authenticate a request without writing a response. Loads the user from the
 * DB on every call: deleted/suspended users and revoked tokens are rejected,
 * and `role` always comes from the DB, never from the token.
 */
export async function getAuthUser(req: NextApiRequest): Promise<AuthResult> {
  const token = getTokenFromRequest(req)
  if (!token) return { ok: false, status: 401, error: 'Unauthorized' }
  if (!isJwtConfigured()) {
    console.error('[auth] No JWT signing secret configured (JWT_SECRET / SUPABASE_JWT_SECRET / SUPABASE_JWT_SECRET_KEY)')
    return { ok: false, status: 500, error: 'Server authentication is not configured' }
  }
  const claims = await verifyToken(token)
  if (!claims) return { ok: false, status: 401, error: 'Invalid or expired token' }

  // Support access (lib/impersonation): checked before anything else. The
  // block list is the one place that decides what a support session may do.
  const imp = readImpersonation(claims as unknown as Record<string, unknown>)
  if (imp === 'invalid') return { ok: false, status: 401, error: 'Invalid or expired token' }
  let adminCheck: Promise<boolean> | null = null
  if (imp) {
    const lang = pickLang(req.cookies?.['wabek_lang'], req.headers?.['accept-language'])
    // Web dashboard only: the cookie, never a bearer token (mobile app, scripts).
    if (tokenFromBearer(req)) { const e = webOnlyError(lang); return { ok: false, status: 403, error: e.error, code: e.code } }
    const rule = impersonationBlock(req.method, req.url)
    if (rule) { const e = blockedError(lang, rule); return { ok: false, status: 403, error: e.error, code: e.code } }
    // Revocable sessions only.
    if (typeof claims.sid !== 'string' || !claims.sid) return { ok: false, status: 401, error: 'Invalid or expired token' }
    // The admin must still be an active platform admin.
    adminCheck = loadUserRow(imp.adminId)
      .then(({ row }) => !!row && row.role === 'admin' && row.is_active !== false && !row.sub_account_of && row.id === imp.adminId)
      .catch(() => false)
  }

  let loaded: { row: UserRow | null; failed: boolean }
  // A token naming a session (sid, migration 240) stops working once that
  // session is revoked. Looked up in parallel with the user row; tokens
  // without a sid and unavailable lookups behave as before.
  let sessionRevoked: Promise<boolean> = Promise.resolve(false)
  if (typeof claims.sid === 'string' && claims.sid) {
    const sid = claims.sid
    sessionRevoked = import('./governance/sessions')
      .then(m => m.isSessionRevoked(sid, claims.userId, req))
      .catch(() => false)
  }
  try {
    loaded = await loadUserRow(claims.userId)
  } catch (e) {
    console.error('[auth] user lookup error:', e)
    return { ok: false, status: 503, error: 'Service unavailable' }
  }
  if (loaded.failed) return { ok: false, status: 503, error: 'Service unavailable' }
  const u = loaded.row
  if (!u) return { ok: false, status: 401, error: 'Invalid or expired token' }
  // WABEK support may look into a suspended account.
  if (u.is_active === false && !imp) return { ok: false, status: 403, ...ACCOUNT_SUSPENDED_ERROR }

  const tokenTv = typeof claims.tv === 'number' ? claims.tv : 0
  const dbTv = typeof u.token_version === 'number' ? u.token_version : 0
  if (tokenTv < dbTv) return { ok: false, status: 401, error: 'Session expired. Please log in again.' }
  if (await sessionRevoked) return { ok: false, status: 401, error: 'Session expired. Please log in again.', code: 'session_revoked' }
  if (imp) {
    if (!(await adminCheck)) return { ok: false, status: 401, error: 'Session expired. Please log in again.', code: 'session_revoked' }
    // Support access opens an account owner's dashboard, never a member login or a workspace.
    if (u.sub_account_of || u.role === 'admin') return { ok: false, status: 401, error: 'Invalid or expired token' }
  }

  if (!imp && u.role !== 'admin') {
    const { maintenanceError, maintenanceOn } = await import('./maintenance')
    if (await maintenanceOn()) return { ok: false, status: 503, ...maintenanceError(pickLang(req.cookies?.['wabek_lang'], req.headers?.['accept-language'])) }
  }

  const base: JWTPayload = {
    userId: u.id,
    email: u.email,
    role: u.role === 'admin' ? 'admin' : 'user',
    tv: tokenTv,
    ...(typeof claims.sid === 'string' && claims.sid ? { sid: claims.sid } : {}),
    iat: claims.iat,
    exp: claims.exp,
    ...(imp ? {
      imp: imp.adminId, imp_reason: imp.reason, imp_id: imp.id, imp_start: Math.floor(imp.startedAt / 1000),
      impersonatedBy: imp.adminId, impersonation: imp,
    } : {}),
  }
  const r = await resolveAccount(u, base, !imp && typeof claims.ws === 'string' ? claims.ws : null)
  if (!r.ok) return r
  // Every write made during a support session is in the account's audit
  // trail with impersonated_by (best effort, not awaited).
  if (imp && isWriteMethod(req.method) && !String(req.url || '').startsWith('/api/admin/impersonate')) {
    import('./impersonation/server')
      .then(m => m.recordImpersonatedRequest(req, r.payload))
      .catch(() => {})
  }
  // Account IP allow-list (#101): off unless the owner turned it on.
  try {
    const { sessionIpAllowed, IP_BLOCKED_ERROR } = await import('./governance/guard')
    if (!(await sessionIpAllowed(req, r.payload.userId, !r.payload.actualUserId))) {
      return { ok: false, status: 401, error: IP_BLOCKED_ERROR.error, code: IP_BLOCKED_ERROR.code }
    }
  } catch { /* governance unavailable → previous behaviour */ }
  return r
}

/** The account a signed-in person acts for: their own, the owner's (team member) or a client workspace (agency). */
async function resolveAccount(u: UserRow, base: JWTPayload, ws: string | null): Promise<AuthResult> {
  // Sub-account (team member): all data calls run against the owner's ID,
  // but only while the membership and the owner's account are active.
  if (u.sub_account_of) {
    try {
      const { supabaseAdmin } = await import('./supabase')
      const [{ data: memberships, error }, owner] = await Promise.all([
        supabaseAdmin().from('team_members')
          .select('*')
          .eq('owner_id', u.sub_account_of)
          .eq('user_id', u.id)
          .eq('status', 'active')
          .limit(1),
        loadUserRow(u.sub_account_of),
      ])
      if (error || owner.failed) {
        if (error) console.error('[auth] membership lookup failed:', error.message)
        return { ok: false, status: 503, error: 'Service unavailable' }
      }
      const m = memberships?.[0]
      if (!m) return { ok: false, status: 403, ...TEAM_ACCESS_ENDED_ERROR }
      if (owner.row?.is_active === false) return { ok: false, status: 403, ...ACCOUNT_SUSPENDED_ERROR }
      const memberRole: MemberRole = (['admin', 'agent', 'viewer'] as const).includes(m.role) ? m.role : 'viewer'
      const memberPermissions = effectivePermissions(memberRole, (m as { permissions?: unknown }).permissions)
      return { ok: true, payload: { ...base, userId: u.sub_account_of, actualUserId: u.id, memberRole, memberPermissions } }
    } catch (e) {
      console.error('[auth] membership lookup error:', e)
      return { ok: false, status: 503, error: 'Service unavailable' }
    }
  }

  // Agency mode (#105): an account owner working in a client workspace acts
  // like a team member of the client with the role the client granted. Link
  // ended / client suspended → the session simply stays in their own account.
  if (ws) {
    try {
      const { workspaceAccess } = await import('./governance/guard')
      const access = await workspaceAccess(u.id, ws)
      if (access) {
        return { ok: true, payload: { ...base, userId: ws, actualUserId: u.id, memberRole: access.role, memberPermissions: agencyPermissions(access.role, access.permissions), ws } }
      }
    } catch { /* fall back to the own account */ }
  }

  return { ok: true, payload: base }
}

export async function requireAuth(
  req: NextApiRequest,
  res: NextApiResponse
): Promise<JWTPayload | null> {
  const r = await getAuthUser(req)
  if (!r.ok) {
    res.status(r.status).json(r.code ? { error: r.error, code: r.code } : { error: r.error })
    return null
  }
  return r.payload
}

/**
 * Owner-only endpoints. Account owners always pass; team members pass only
 * if their team role is in `allowedMemberRoles` (default: none).
 */
export async function requireOwnerOrRole(
  req: NextApiRequest,
  res: NextApiResponse,
  allowedMemberRoles: readonly MemberRole[] = []
): Promise<JWTPayload | null> {
  const user = await requireAuth(req, res)
  if (!user) return null
  if (user.actualUserId) {
    if (!user.memberRole || !allowedMemberRoles.includes(user.memberRole)) {
      res.status(403).json({ error: 'Only the account owner can do this' })
      return null
    }
  }
  return user
}

// ── Team member permissions (server-side) ────────────────────────────────────
// Account owners and team `admin`s can do everything. Other members get a
// level per dashboard section (lib/team-permissions.ts): none / view / edit.
//   none → the section is hidden and its API refuses reads and writes;
//   view → GET/HEAD only;  edit → reads and writes.
// Account-wide areas (settings, team, billing) stay readable (the layout
// needs them) but only the owner or a team admin may change them.
// Endpoints that only ever touch the caller's own profile / password /
// devices / notifications keep using requireAuth.
export type MemberArea =
  | 'inbox' | 'contacts' | 'quick_replies'
  | 'campaigns' | 'automation' | 'chatbot' | 'ai' | 'segments' | 'links'
  | 'instances' | 'settings' | 'integrations' | 'team' | 'billing'
  | 'crm'
  | 'commerce'
  | 'connectors'
  | 'growth'
  | 'send_quality'
  | 'appointments'
  | 'reports'
  | 'channels'
  | 'email_marketing'
  | 'lead_capture'
  | 'onboarding'
  | 'ai_agent'
  | 'governance'
  | 'crm_automation'
  | 'insights'
  | 'b2b'
  | 'delivery'
  | 'portal'
  | 'journeys'
  | 'apps'
  | 'field_team'
  | 'voice_video'
  | 'migration'

const AREA_GROUP: Partial<Record<MemberArea, PermGroup>> = {
  inbox: 'inbox', quick_replies: 'inbox',
  contacts: 'contacts', segments: 'contacts',
  campaigns: 'campaigns',
  automation: 'automation', chatbot: 'automation', ai: 'automation',
  links: 'links',
  instances: 'numbers',
  integrations: 'integrations',
  crm: 'crm',
  commerce: 'commerce',
  connectors: 'connectors',
  growth: 'growth',
  send_quality: 'send_quality',
  appointments: 'appointments',
  reports: 'reports',
  channels: 'channels',
  email_marketing: 'email_marketing',
  lead_capture: 'lead_capture',
  // onboarding (setup wizard, template packs): no group → read-only for non-admin members
  ai_agent: 'ai_agent',
  governance: 'governance',
  crm_automation: 'crm_automation',
  insights: 'insights',
  b2b: 'b2b',
  delivery: 'delivery',
  portal: 'portal',
  journeys: 'journeys',
  apps: 'apps',
  field_team: 'field_team',
  voice_video: 'voice_video',
  migration: 'migration',
}
const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

/** Whether a (team) caller may perform `method` in `area`. Owners/admins always may. */
export function memberCan(user: Pick<JWTPayload, 'actualUserId' | 'memberRole' | 'memberPermissions'>, area: MemberArea, method: string): boolean {
  if (!user.actualUserId) return true
  const role = user.memberRole || 'viewer'
  if (role === 'admin') return true
  const read = READ_METHODS.has(String(method || 'GET').toUpperCase())
  const group = AREA_GROUP[area]
  if (!group) return read // settings / team / billing: read-only for non-admin members
  const perms = user.memberPermissions || effectivePermissions(role, null)
  return levelAllows(perms[group], read ? 'view' : 'edit')
}

/**
 * Owner, team admin, or a member with `level` on `group` (e.g. a developer
 * with edit on integrations may manage API keys).
 */
export async function requireOwnerOrPermission(
  req: NextApiRequest,
  res: NextApiResponse,
  group: PermGroup,
  level: 'view' | 'edit' = 'edit'
): Promise<JWTPayload | null> {
  const user = await requireAuth(req, res)
  if (!user) return null
  if (user.actualUserId && user.memberRole !== 'admin') {
    const perms = user.memberPermissions || effectivePermissions(user.memberRole || 'viewer', null)
    if (!levelAllows(perms[group], level)) {
      res.status(403).json({ error: 'Your team role does not allow this action', code: 'member_forbidden', role: user.memberRole || 'viewer' })
      return null
    }
  }
  return user
}

/**
 * requireAuth + team-role check for `area`. Writes (POST/PUT/PATCH/DELETE)
 * by a viewer, or by an agent outside inbox/contacts/quick replies, get 403
 * `{ code: 'member_forbidden' }`. Pass `opts.write` to treat a POST as a
 * write/read explicitly (e.g. a POST that only previews data → write:false).
 */
export async function requireMemberAccess(
  req: NextApiRequest,
  res: NextApiResponse,
  area: MemberArea,
  opts: { write?: boolean } = {}
): Promise<JWTPayload | null> {
  const user = await requireAuth(req, res)
  if (!user) return null
  const method = opts.write === undefined ? String(req.method || 'GET') : (opts.write ? 'POST' : 'GET')
  if (!memberCan(user, area, method)) {
    res.status(403).json({
      error: 'Your team role does not allow this action',
      code: 'member_forbidden',
      role: user.memberRole || 'viewer',
    })
    return null
  }
  return user
}

export async function requireAdmin(
  req: NextApiRequest,
  res: NextApiResponse
): Promise<JWTPayload | null> {
  const user = await requireAuth(req, res)
  if (!user) return null
  if (user.role !== 'admin' || user.actualUserId || user.impersonatedBy) {
    res.status(403).json({ error: 'Forbidden: Admin access required' })
    return null
  }
  return user
}

export function generateApiKey(): { key: string; prefix: string; hash: string } {
  const key = `wbk_${randomBytes(32).toString('hex')}`
  const prefix = key.slice(0, 12)
  const hash = createHash('sha256').update(key).digest('hex')
  return { key, prefix, hash }
}

// ── Account creation (shared by every sign-up path) ──────────────────────────
export interface NewUserFields {
  email: string
  name: string
  /** '' for accounts that sign in with a provider only (no password). */
  passwordHash: string
  phone?: string | null
  isVerified: boolean
  avatarUrl?: string
  referredBy?: string | null
  /** Language the person signed up in (en, ar, fr, tr). */
  language?: string
  /** Time zone of the device they signed up on. */
  timezone?: string | null
}

export type CreatedUser = {
  id: string; email: string; name: string; role: string; token_version?: number | null
  plan_id?: string | null; trial_ends_at?: string | null; language?: string | null
  [k: string]: unknown
}

/**
 * Insert a new user the same way for every sign-up path (email + password,
 * Google / Facebook / GitHub): Free plan, the default trial, an API key.
 */
export async function createUserAccount(f: NewUserFields): Promise<{ ok: true; user: CreatedUser } | { ok: false; error: string }> {
  const { supabaseAdmin } = await import('./supabase')
  const { getSetting } = await import('./settings')
  const { v4: uuidv4 } = await import('uuid')
  const db = supabaseAdmin()

  const { planByCode } = await import('./plan-codes')
  // Not found or no answer: the database puts the account on the Free plan itself.
  const freePlan = await planByCode(db, 'free').catch(() => null)
  const rawDays = Number(await getSetting('default_trial_days', 14))
  const trialDays = Number.isFinite(rawDays) && rawDays >= 0 ? rawDays : 14

  const row: Record<string, unknown> = {
    id: uuidv4(),
    email: f.email,
    name: f.name,
    phone: f.phone || null,
    password_hash: f.passwordHash,
    role: 'user',
    plan_id: freePlan?.id || null,
    api_key: generateApiKey().key,
    is_active: true,
    is_verified: f.isVerified,
    trial_ends_at: new Date(Date.now() + trialDays * 24 * 60 * 60 * 1000).toISOString(),
    referred_by: f.referredBy || null,
    ...(f.language ? { language: f.language } : {}),
    ...(f.timezone ? { timezone: f.timezone } : {}),
    ...(f.avatarUrl ? { avatar_url: f.avatarUrl } : {}),
  }
  let { data, error } = await db.from('users').insert(row).select().single()
  if (error && f.avatarUrl && /avatar_url/.test(error.message || '')) {
    // Before migration 043 there is no avatar_url column: sign up without the picture.
    const { avatar_url: _a, ...withoutAvatar } = row
    ;({ data, error } = await db.from('users').insert(withoutAvatar).select().single())
  }
  if (error || !data) {
    console.error('[auth] user insert failed:', error?.message)
    return { ok: false, error: 'Failed to create user' }
  }
  const user = data as CreatedUser
  return { ok: true, user: { ...user, token_version: user.token_version ?? 0 } }
}

/**
 * system_settings key of a one-time magic sign-in token (Wix "open dashboard"):
 * only the SHA-256 of the token is stored, never the token itself.
 */
export function magicLoginKey(token: string): string {
  return `magic_login_${createHash('sha256').update(token).digest('hex')}`
}

// ── OAuth (Supabase) user linking ─────────────────────────────────────────────
export const ALLOWED_OAUTH_PROVIDERS = ['google', 'github', 'facebook'] as const
export type OAuthProvider = typeof ALLOWED_OAUTH_PROVIDERS[number]

export interface SupabaseOAuthUser {
  email?: string | null
  email_confirmed_at?: string | null
  app_metadata?: { provider?: string; providers?: string[] } | null
  user_metadata?: Record<string, any> | null
}

/**
 * Validate a Supabase auth user and find/create the matching local user.
 * Only verified emails from allow-listed OAuth providers are accepted —
 * otherwise anyone could sign up to Supabase with email+password using a
 * victim's address and be linked to the victim's account.
 *
 * Linking to an existing local account:
 *  - verified account → signed in (the provider and the account agree on who
 *    owns the address);
 *  - account whose email was NEVER verified → it may have been created by
 *    someone who does not own the address, waiting for the owner to show up
 *    (pre-registration hijack). The provider has just proved ownership, so the
 *    owner takes the account over: the password and the (unverified) phone
 *    chosen at sign-up are removed, pending codes and sessions are revoked, and
 *    the account becomes verified. Whoever set that password can't use it any more.
 */
export async function findOrCreateOAuthUser(oauthUser: SupabaseOAuthUser, signUp: { referredBy?: string | null; language?: string; timezone?: string | null } = {}): Promise<
  | { ok: true; user: CreatedUser; avatar: string; claimed?: boolean; created?: boolean }
  | { ok: false; status: number; error: string; code: string }
> {
  const provider = oauthUser?.app_metadata?.provider
  if (!oauthUser?.email || !oauthUser.email_confirmed_at) {
    return { ok: false, status: 401, error: 'Email not verified by provider', code: 'oauth_unverified' }
  }
  if (!provider || !(ALLOWED_OAUTH_PROVIDERS as readonly string[]).includes(provider)) {
    return { ok: false, status: 401, error: 'Unsupported sign-in provider', code: 'oauth_provider' }
  }

  const email = String(oauthUser.email).toLowerCase().trim()
  const meta = oauthUser.user_metadata || {}
  const name = String(meta.full_name || meta.name || meta.user_name || email.split('@')[0]).slice(0, 100)
  const avatarRaw = meta.avatar_url || meta.picture || ''
  const avatar = typeof avatarRaw === 'string' && /^https:\/\//i.test(avatarRaw) ? avatarRaw.slice(0, 500) : ''

  const { supabaseAdmin } = await import('./supabase')
  const db = supabaseAdmin()
  const { data: existing, error: findErr } = await db.from('users')
    .select('*').eq('email', email).maybeSingle()
  if (findErr) {
    console.error('[oauth] user lookup failed:', findErr.message)
    return { ok: false, status: 500, error: 'Server error', code: 'server_error' }
  }

  if (existing) {
    if (existing.is_active === false) return { ok: false, status: 403, ...ACCOUNT_SUSPENDED_ERROR }
    let user: CreatedUser = existing
    let claimed = false
    if (existing.is_verified === false) {
      const patch = { password_hash: '', phone: null, is_verified: true, failed_login_attempts: 0, locked_until: null }
      const { error: claimErr } = await db.from('users').update(patch).eq('id', existing.id)
      if (claimErr) {
        console.error('[oauth] claiming unverified account failed:', claimErr.message)
        return { ok: false, status: 500, error: 'Server error', code: 'server_error' }
      }
      await db.from('otp_pending').update({ is_used: true }).eq('user_id', existing.id).eq('is_used', false)
      const tv = await bumpTokenVersion(existing.id)
      user = { ...existing, ...patch, token_version: tv ?? existing.token_version }
      claimed = true
      try {
        const { logAction } = await import('./middleware')
        await logAction({ userId: existing.id, action: 'oauth_claimed_unverified_account', details: { provider } })
      } catch { /* best effort */ }
    }
    if (avatar && avatar !== existing.avatar_url) {
      // Best effort: users.avatar_url only exists from migration 043.
      const { error: avErr } = await db.from('users').update({ avatar_url: avatar }).eq('id', existing.id)
      if (avErr && !/avatar_url/.test(avErr.message || '')) console.error('[oauth] avatar update failed:', avErr.message)
    }
    return { ok: true, user, avatar, claimed }
  }

  const { getSetting } = await import('./settings')
  const allowReg = await getSetting('allow_registration', 'true')
  if (allowReg === 'false' || allowReg === false) {
    return { ok: false, status: 403, error: 'Registration is currently disabled', code: 'registration_disabled' }
  }

  const { maintenanceError, maintenanceOn } = await import('./maintenance')
  if (await maintenanceOn()) return { ok: false, status: 503, ...maintenanceError('en') }

  // The provider verified the address, so the account is verified from the start.
  const created = await createUserAccount({ email, name, passwordHash: '', isVerified: true, avatarUrl: avatar || undefined, ...signUp })
  if (!created.ok) return { ok: false, status: 500, error: 'Failed to create user', code: 'server_error' }
  return { ok: true, user: created.user, avatar, created: true }
}
