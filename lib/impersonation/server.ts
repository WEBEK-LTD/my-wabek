// Admin "Log in as user" (support access) — server side.
//
// Design (see lib/impersonation/policy.ts for the pure rules):
//   - The admin's own session token is kept in a separate HttpOnly cookie,
//     `wabek_admin_token`, scoped to Path=/api/admin/impersonate and
//     SameSite=Strict, so it is only ever sent to the stop / extend
//     endpoints and never reachable from JavaScript.
//   - `wabek_token` is replaced by a support-session token for the account
//     owner: claims `imp` (admin id), `imp_reason`, `imp_id`, `imp_start`, a
//     `sid` of its own auth_sessions row (method 'support', "Support access by
//     WABEK") and a 60-minute expiry, extendable up to 4 hours.
//   - `wabek_imp` (not secret, readable by the dashboard) only says a support
//     session is active, so an expired one can be left cleanly.
//   - Every start / extend / stop is written to the admin logs (system_logs)
//     and to the account's own audit trail; every write request made during
//     the session is in the account's audit trail with impersonated_by.
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '../supabase'
import {
  appendSetCookie, getAuthUser, getTokenFromRequest, sessionCookie, signToken, verifyToken, type JWTPayload,
} from '../auth'
import { getClientIp, hitRateLimit, logAction } from '../middleware'
import { isMissingDbObject } from '../db-compat'
import { getSetting } from '../settings'
import { createSession, revokeSessions, isSessionRevoked } from '../governance/sessions'
import { requestIp } from '../governance/guard'
import {
  ADMIN_COOKIE, ADMIN_COOKIE_PATH, IMP_MAX_MS, MARKER_COOKIE, SESSION_DEVICE_LABEL, SESSION_METHOD, START_RATE,
  canExtend, decideStart, extendExpiry, grantExpiry, impersonationClaims, isUuid, normalizeApiPath, normalizeReason,
  readImpersonation, type Impersonation, type TargetRow,
} from './policy'

export class ImpError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message) }
}

const secure = () => (process.env.NODE_ENV === 'production' ? '; Secure' : '')
const cookieMaxAge = () => Math.ceil(IMP_MAX_MS / 1000) + 600

function adminCookie(token: string): string {
  return `${ADMIN_COOKIE}=${token}; HttpOnly; Path=${ADMIN_COOKIE_PATH}; Max-Age=${cookieMaxAge()}; SameSite=Strict${secure()}`
}
function markerCookie(id: string): string {
  return `${MARKER_COOKIE}=${id}; Path=/; Max-Age=${cookieMaxAge()}; SameSite=Lax${secure()}`
}
function supportSessionCookie(token: string): string {
  // The JWT's own exp (60 min) is what ends the session; the cookie only
  // has to outlive it so an expired token can still be exchanged on stop.
  return `wabek_token=${token}; HttpOnly; Path=/; Max-Age=${cookieMaxAge()}; SameSite=Lax${secure()}`
}
function clearCookies(res: NextApiResponse, alsoSession = false) {
  appendSetCookie(res, `${ADMIN_COOKIE}=; HttpOnly; Path=${ADMIN_COOKIE_PATH}; Max-Age=0; SameSite=Strict${secure()}`)
  appendSetCookie(res, `${MARKER_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax${secure()}`)
  if (alsoSession) appendSetCookie(res, `wabek_token=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax${secure()}`)
}

/**
 * CSRF / same-origin check for the impersonation POSTs: the Origin (or
 * Referer) must be this site. The cookies are SameSite as well; this is the
 * second layer.
 */
export function sameOrigin(req: NextApiRequest): boolean {
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().toLowerCase()
  const src = String(req.headers.origin || req.headers.referer || '')
  if (!host || !src) return false
  try {
    return new URL(src).host.toLowerCase() === host
  } catch {
    return false
  }
}

interface UserLite extends TargetRow { email: string; name?: string | null; language?: string | null; token_version?: number | null }

async function loadUsers(ids: string[]): Promise<Map<string, UserLite>> {
  const db = supabaseAdmin()
  const want = [...new Set(ids.filter(isUuid))]
  const m = new Map<string, UserLite>()
  if (!want.length) return m
  const full = 'id, email, name, role, is_active, sub_account_of, token_version, language, deletion_requested_at'
  let r = await db.from('users').select(full).in('id', want)
  if (r.error && isMissingDbObject(r.error)) {
    // Older schema (deletion_requested_at from 036, language from 006).
    r = await db.from('users').select('id, email, name, role, is_active, sub_account_of, token_version').in('id', want) as typeof r
  }
  if (r.error) throw r.error
  for (const u of (r.data || []) as unknown as UserLite[]) m.set(u.id, u)
  return m
}

const minutes = (ms: number) => Math.max(1, Math.round(ms / 60_000))

/** One audit event in the account's own trail, whatever its plan (support access is always shown). */
async function accountAudit(req: NextApiRequest | null, p: {
  accountId: string; adminId: string; adminEmail: string; action: string; summary: string; entityId?: string | null
  /** Structured details (stored in `after`) so the dashboard can show the event in the reader's language. */
  details?: Record<string, unknown>
}): Promise<void> {
  const row: Record<string, unknown> = {
    user_id: p.accountId,
    actor_id: p.adminId,
    actor_label: `${p.adminEmail} (WABEK support)`.slice(0, 200),
    via: 'dashboard',
    action: p.action.slice(0, 60),
    entity_type: 'impersonation',
    entity_id: p.entityId || null,
    summary: p.summary.slice(0, 300),
    after: p.details || null,
    ip_address: req ? requestIp(req).slice(0, 64) || null : null,
    user_agent: req ? String(req.headers['user-agent'] || '').slice(0, 300) || null : null,
    impersonated_by: p.adminId,
  }
  try {
    const db = supabaseAdmin()
    let { error } = await db.from('audit_events').insert(row)
    if (error && /impersonated_by/.test(error.message || '')) {
      const { impersonated_by: _i, ...rest } = row
      ;({ error } = await db.from('audit_events').insert(rest))
    }
    if (error && !isMissingDbObject(error)) console.error('[impersonation] audit failed:', error.message)
  } catch (e) {
    console.error('[impersonation] audit error:', e)
  }
}

const adminEmailCache = new Map<string, { email: string; exp: number }>()

async function adminEmailOf(impId: string | undefined, adminId: string): Promise<string> {
  const key = impId || adminId
  const hit = adminEmailCache.get(key)
  if (hit && hit.exp > Date.now()) return hit.email
  let email = 'admin'
  try {
    const { data } = await supabaseAdmin().from('users').select('email').eq('id', adminId).maybeSingle()
    email = (data as { email?: string } | null)?.email || email
  } catch { /* label without the address */ }
  adminEmailCache.set(key, { email, exp: Date.now() + 10 * 60_000 })
  if (adminEmailCache.size > 500) adminEmailCache.clear()
  return email
}

/** Write requests made during a support session (called from getAuthUser, not awaited). */
export async function recordImpersonatedRequest(req: NextApiRequest, user: JWTPayload): Promise<void> {
  if (!user.impersonatedBy) return
  const path = normalizeApiPath(req.url || '') || '?'
  await accountAudit(req, {
    accountId: user.userId,
    adminId: user.impersonatedBy,
    adminEmail: await adminEmailOf(user.imp_id, user.impersonatedBy),
    action: 'request',
    summary: `${String(req.method || 'POST').toUpperCase()} ${path}`,
    entityId: user.imp_id || null,
  }).catch(() => {})
}

async function notifyOwner(account: UserLite, reason: string): Promise<boolean> {
  const raw = await getSetting('impersonation_notify_user', true)
  if (raw === false || raw === 'false') return false
  try {
    const { insertCodedNotification } = await import('../notification-codes')
    await insertCodedNotification({
      userId: account.id, type: 'system', code: 'support_access', params: { reason },
      title: 'WABEK support accessed your account', body: `WABEK support accessed your account for: ${reason}`,
      link: '/dashboard/security',
    })
  } catch (e) { console.error('[impersonation] notification failed:', e) }
  try {
    const { sendGovEmail, appUrl } = await import('../governance/emails')
    await sendGovEmail('support', account.email, appUrl('/dashboard/security'), { reason }, account.language)
  } catch (e) { console.error('[impersonation] email failed:', e) }
  return true
}

// ── Start ────────────────────────────────────────────────────────────────────
export async function startImpersonation(req: NextApiRequest, res: NextApiResponse, admin: JWTPayload, body: Record<string, unknown>) {
  const adminToken = getTokenFromRequest(req)
  if (!adminToken) throw new ImpError(401, 'unauthorized', 'Unauthorized')
  if (!(await hitRateLimit(`imp-start:${admin.userId}`, START_RATE.max, START_RATE.windowSeconds))) {
    throw new ImpError(429, 'rate_limited', 'Too many support sessions started. Try again later.')
  }
  const targetId = typeof body.userId === 'string' ? body.userId : typeof body.user_id === 'string' ? body.user_id : ''
  if (!isUuid(targetId)) throw new ImpError(400, 'invalid_user', 'Invalid user')
  const users = await loadUsers([targetId, admin.userId])
  const target = users.get(targetId) || null
  const owner = target?.sub_account_of ? (await loadUsers([target.sub_account_of])).get(target.sub_account_of) || null : null
  const decision = decideStart({ adminId: admin.userId, reason: body.reason, alreadyImpersonating: !!admin.impersonatedBy, target, owner })
  if (!decision.ok) throw new ImpError(decision.status, decision.code, REFUSAL_TEXT[decision.code])
  const account = (decision.viaMember ? owner : target) as UserLite
  const reason = normalizeReason(body.reason) as string
  const ticketId = isUuid(body.ticket_id) ? body.ticket_id : null
  const adminEmail = users.get(admin.userId)?.email || admin.email
  const now = Date.now()
  const expiresAt = grantExpiry(now, now)
  const db = supabaseAdmin()

  // Its own revocable session row; without one there is no support access.
  const sid = await createSession({
    userId: account.id, accountId: account.id, method: SESSION_METHOD, req,
    device: SESSION_DEVICE_LABEL, expiresAt: new Date(expiresAt),
  })
  if (!sid) throw new ImpError(503, 'not_migrated', 'This feature is being set up. Try again shortly.')
  const { data: row, error } = await db.from('impersonation_sessions').insert({
    admin_id: admin.userId, admin_email: adminEmail, account_id: account.id,
    requested_user_id: target!.id, reason, ticket_id: ticketId, session_id: sid,
    started_at: new Date(now).toISOString(), expires_at: new Date(expiresAt).toISOString(),
    ip_address: getClientIp(req).slice(0, 64), user_agent: String(req.headers['user-agent'] || '').slice(0, 300) || null,
  }).select('id').single()
  if (error || !row) {
    await revokeSessions({ ids: [sid], userId: account.id, by: admin.userId }).catch(() => 0)
    if (error && isMissingDbObject(error)) throw new ImpError(503, 'not_migrated', 'This feature is being set up. Try again shortly.')
    throw error || new Error('impersonation_sessions insert failed')
  }
  const id = (row as { id: string }).id
  const token = await signToken({
    userId: account.id, email: account.email, role: 'user',
    tv: typeof account.token_version === 'number' ? account.token_version : 0, sid,
    ...impersonationClaims({ adminId: admin.userId, reason, id, startedAt: now }),
  }, { expiresAt })

  appendSetCookie(res, adminCookie(adminToken))
  appendSetCookie(res, supportSessionCookie(token))
  appendSetCookie(res, markerCookie(id))

  const details = { impersonation_id: id, reason, account_id: account.id, account_email: account.email, requested_user_id: target!.id, ticket_id: ticketId, expires_at: new Date(expiresAt).toISOString(), via_member: decision.viaMember }
  await Promise.all([
    logAction({ userId: admin.userId, action: 'admin_impersonation_start', resource: 'user', resourceId: account.id, details: { ...details, admin_email: adminEmail }, ipAddress: getClientIp(req) }),
    accountAudit(req, { accountId: account.id, adminId: admin.userId, adminEmail, action: 'start', entityId: id, summary: `Support access started · ${reason} · ${minutes(expiresAt - now)} min`, details: { reason, admin_email: adminEmail, minutes: minutes(expiresAt - now) } }),
  ])
  const notified = await notifyOwner(account, reason)
  if (notified) db.from('impersonation_sessions').update({ notified: true }).eq('id', id).then(() => {}, () => {})
  return { ok: true, redirect: '/dashboard', expires_at: new Date(expiresAt).toISOString(), account: { id: account.id, email: account.email, name: account.name || null }, via_member: decision.viaMember }
}

const REFUSAL_TEXT: Record<string, string> = {
  invalid_reason: 'Enter a reason (at least 3 characters).',
  not_found: 'User not found.',
  owner_not_found: 'The account owner of this team member was not found.',
  self: 'You cannot log in as yourself.',
  target_admin: 'You cannot log in as another admin.',
  target_suspended: 'This account is suspended. Activate it first.',
  target_deleted: 'This account is being deleted.',
  already_impersonating: 'You are already viewing an account. Return to admin first.',
}

// ── Admin token (the stored one) ─────────────────────────────────────────────
/** Validates the stored admin token with every normal check (as if it were the session). */
async function storedAdmin(req: NextApiRequest): Promise<{ token: string; user: JWTPayload } | null> {
  const token = req.cookies?.[ADMIN_COOKIE]
  if (!token || token.length > 4096) return null
  const probe = {
    headers: { ...req.headers, authorization: `Bearer ${token}` },
    cookies: {},
    url: '/api/admin/users',
    method: 'GET',
    socket: req.socket,
    query: {},
  } as unknown as NextApiRequest
  const r = await getAuthUser(probe)
  if (!r.ok || r.payload.role !== 'admin' || r.payload.actualUserId || r.payload.impersonatedBy) return null
  return { token, user: r.payload }
}

async function endRecord(imp: Impersonation, endReason: 'stopped' | 'expired' | 'signed_out' | 'revoked'): Promise<{ startedAt: number; endedAt: number } | null> {
  const db = supabaseAdmin()
  const endedAt = Date.now()
  try {
    const { data } = await db.from('impersonation_sessions').update({ ended_at: new Date(endedAt).toISOString(), end_reason: endReason })
      .eq('id', imp.id).is('ended_at', null).select('id')
    if (!data?.length) return null // already ended
  } catch { /* table missing: still revoke below */ }
  return { startedAt: imp.startedAt, endedAt }
}

async function finish(req: NextApiRequest, claims: JWTPayload, imp: Impersonation, endReason: 'stopped' | 'expired' | 'signed_out' | 'revoked') {
  const revokedAlready = claims.sid ? await isSessionRevoked(claims.sid, claims.userId).catch(() => false) : false
  const reasonFinal = revokedAlready && endReason === 'stopped' ? 'revoked' : endReason
  if (claims.sid) await revokeSessions({ ids: [claims.sid], userId: claims.userId, by: imp.adminId }).catch(() => 0)
  const ended = await endRecord(imp, reasonFinal)
  if (!ended) return
  const users = await loadUsers([imp.adminId, claims.userId]).catch(() => new Map<string, UserLite>())
  const adminEmail = users.get(imp.adminId)?.email || 'admin'
  const mins = minutes(ended.endedAt - ended.startedAt)
  await Promise.all([
    logAction({ userId: imp.adminId, action: 'admin_impersonation_stop', resource: 'user', resourceId: claims.userId, details: { impersonation_id: imp.id, reason: imp.reason, end_reason: reasonFinal, duration_minutes: mins, account_email: users.get(claims.userId)?.email || null, admin_email: adminEmail }, ipAddress: getClientIp(req) }),
    accountAudit(req, { accountId: claims.userId, adminId: imp.adminId, adminEmail, action: 'stop', entityId: imp.id, summary: `Support access ended (${reasonFinal}) · ${imp.reason} · ${mins} min`, details: { reason: imp.reason, admin_email: adminEmail, minutes: mins, end_reason: reasonFinal } }),
  ])
}

// ── Stop ─────────────────────────────────────────────────────────────────────
/**
 * Ends the support session (also after it expired), puts the admin's own
 * token back into `wabek_token` and clears the admin cookie. Without a valid
 * stored admin token the browser is simply signed out.
 */
export async function stopImpersonation(req: NextApiRequest, res: NextApiResponse): Promise<{ redirect: string; restored: boolean }> {
  const raw = req.cookies?.['wabek_token']
  const claims = raw ? await verifyToken(raw, { allowExpiredSupportSession: true }) : null
  const imp = claims ? readImpersonation(claims as unknown as Record<string, unknown>) : null
  const admin = await storedAdmin(req)
  if (claims && imp && imp !== 'invalid') {
    const expired = typeof claims.exp === 'number' && claims.exp * 1000 <= Date.now()
    await finish(req, claims, imp, expired ? 'expired' : 'stopped')
  }
  // Only the admin who started it gets their session back through this cookie.
  const sameAdmin = admin && (!imp || imp === 'invalid' || imp.adminId === admin.user.userId)
  clearCookies(res, !sameAdmin)
  if (sameAdmin) {
    appendSetCookie(res, sessionCookie(admin.token))
    return { redirect: '/admin/users', restored: true }
  }
  // No (valid) support session and no stored admin: nothing to restore.
  return { redirect: `/auth/login?redirect=${encodeURIComponent('/admin/users')}`, restored: false }
}

/** Sign-out from inside a support session (POST /api/auth/me): ends it like "Return to admin" without restoring. */
export async function endOnSignOut(req: NextApiRequest, res: NextApiResponse, user: JWTPayload): Promise<void> {
  if (!user.impersonation) return
  await finish(req, user, user.impersonation, 'signed_out').catch(() => {})
  clearCookies(res)
}

// ── Extend ───────────────────────────────────────────────────────────────────
export async function extendImpersonation(req: NextApiRequest, res: NextApiResponse, user: JWTPayload) {
  const imp = user.impersonation
  if (!imp || !user.sid) throw new ImpError(400, 'not_impersonating', 'No support session is active.')
  const admin = await storedAdmin(req)
  if (!admin || admin.user.userId !== imp.adminId) throw new ImpError(403, 'admin_session_missing', 'Your admin session has ended. Return to admin and sign in again.')
  const now = Date.now()
  const r = extendExpiry(imp.startedAt, imp.expiresAt || now, now)
  if (!r.ok) throw new ImpError(409, r.code, r.code === 'cap_reached' ? 'Support access cannot be extended past 4 hours.' : 'This support session has expired.')
  const token = await signToken({
    userId: user.userId, email: user.email, role: 'user', tv: user.tv, sid: user.sid,
    imp: imp.adminId, imp_reason: imp.reason, imp_id: imp.id, imp_start: Math.floor(imp.startedAt / 1000),
  }, { expiresAt: r.expiresAt })
  const db = supabaseAdmin()
  const iso = new Date(r.expiresAt).toISOString()
  await db.from('auth_sessions').update({ expires_at: iso }).eq('id', user.sid).then(() => {}, () => {})
  const { data: cur } = await db.from('impersonation_sessions').select('extended_count').eq('id', imp.id).maybeSingle()
  await db.from('impersonation_sessions').update({ expires_at: iso, extended_count: ((cur as { extended_count?: number } | null)?.extended_count || 0) + 1 }).eq('id', imp.id)
  appendSetCookie(res, supportSessionCookie(token))
  const adminEmail = admin.user.email
  const added = minutes(r.expiresAt - (imp.expiresAt || now))
  await Promise.all([
    logAction({ userId: imp.adminId, action: 'admin_impersonation_extend', resource: 'user', resourceId: user.userId, details: { impersonation_id: imp.id, reason: imp.reason, expires_at: iso, added_minutes: added, admin_email: adminEmail }, ipAddress: getClientIp(req) }),
    accountAudit(req, { accountId: user.userId, adminId: imp.adminId, adminEmail, action: 'extend', entityId: imp.id, summary: `Support access extended by ${added} min · ${imp.reason} · ${minutes(r.expiresAt - imp.startedAt)} min in total`, details: { reason: imp.reason, admin_email: adminEmail, minutes: minutes(r.expiresAt - imp.startedAt), added_minutes: added } }),
  ])
  return { ok: true, expires_at: iso, can_extend: canExtend(imp.startedAt, r.expiresAt, Date.now()) }
}

// ── Read side ────────────────────────────────────────────────────────────────
/** What the banner needs (GET /api/auth/me → user.impersonation). */
export async function impersonationInfo(user: JWTPayload): Promise<Record<string, unknown> | null> {
  const imp = user.impersonation
  if (!imp) return null
  let adminEmail: string | null = null
  try {
    const { data } = await supabaseAdmin().from('impersonation_sessions').select('admin_email').eq('id', imp.id).maybeSingle()
    adminEmail = (data as { admin_email?: string } | null)?.admin_email || null
  } catch { /* shown without it */ }
  const exp = imp.expiresAt || Date.now()
  return {
    id: imp.id,
    reason: imp.reason,
    admin_email: adminEmail,
    started_at: new Date(imp.startedAt).toISOString(),
    expires_at: new Date(exp).toISOString(),
    hard_expires_at: new Date(imp.startedAt + IMP_MAX_MS).toISOString(),
    can_extend: canExtend(imp.startedAt, exp, Date.now()),
  }
}

export interface ImpSessionRow {
  id: string; admin_id: string | null; admin_email: string; account_id: string; requested_user_id: string | null
  reason: string; ticket_id: string | null; started_at: string; expires_at: string; extended_count: number
  ended_at: string | null; end_reason: string | null; notified: boolean; ip_address: string | null
}

/** Admin → Logs → Support sessions. */
export async function listImpersonationSessions(f: { page: number; limit: number; adminId?: string; accountId?: string; q?: string }) {
  const db = supabaseAdmin()
  let q = db.from('impersonation_sessions').select('*', { count: 'exact' }).order('started_at', { ascending: false })
    .range((f.page - 1) * f.limit, f.page * f.limit - 1)
  if (f.adminId) q = q.eq('admin_id', f.adminId)
  if (f.accountId) q = q.eq('account_id', f.accountId)
  if (f.q) q = q.or(`admin_email.ilike.%${f.q}%,reason.ilike.%${f.q}%`)
  const { data, error, count } = await q
  if (error) throw error
  const rows = (data || []) as ImpSessionRow[]
  const users = await loadUsers(rows.map(r => r.account_id))
  const now = Date.now()
  return {
    total: count || 0,
    sessions: rows.map(r => {
      const u = users.get(r.account_id)
      const active = !r.ended_at && new Date(r.expires_at).getTime() > now
      return { ...r, account_email: u?.email || null, account_name: u?.name || null, status: r.ended_at ? (r.end_reason || 'stopped') : active ? 'active' : 'expired' }
    }),
  }
}
