// Customer portal — server side: settings, sign-in with a WhatsApp code,
// sessions and activity. Data loading lives in ./data.ts (strict isolation).
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireMemberAccess, appendSetCookie, type JWTPayload } from '@/lib/auth'
import { getUserPlanOrThrow, getClientIp, hitRateLimit } from '@/lib/middleware'
import { isMissingDbObject } from '@/lib/db-compat'
import { sendOTP, verifyOTP, OtpSendError } from '@/lib/otp'
import { checkSendAllowed } from '@/lib/wa-smart-send'
import {
  afterFailure, afterSend, afterSuccess, attemptsLeft, canSend, clearPortalCookie, effectiveSections, emptyGuard, lockedFor,
  parseSections, phoneDigits, phoneForms, portalCookie, PORTAL_COOKIE, PORTAL_SLUG_RE, PORTAL_TOKEN_RE,
  sessionUsable, validPhone, type Guard, type SectionMap,
} from './core'
import { newPortalToken, sha256 } from './tokens'
import type { PortalScope } from './data'
import { auditPortalAction } from './adapters'

export type DB = ReturnType<typeof supabaseAdmin>

export class NotMigrated extends Error { constructor() { super('not_migrated') } }

export function check<T>(r: { data: T; error: unknown }): T {
  if (r.error) {
    if (isMissingDbObject(r.error)) throw new NotMigrated()
    throw new Error((r.error as { message?: string })?.message || 'db error')
  }
  return r.data
}

export function sendError(res: NextApiResponse, e: unknown) {
  if (e instanceof NotMigrated) return res.status(503).json({ error: 'The customer portal is not set up on this server yet', code: 'not_migrated' })
  console.error('[portal] error:', (e as Error)?.message)
  return res.status(500).json({ error: 'Something went wrong' })
}

const appUrl = () => (process.env.NEXT_PUBLIC_APP_URL || 'https://waabek.com').replace(/\/+$/, '')
export const portalUrl = (slug: string) => `${appUrl()}/portal/${slug}`
const secureCookies = () => process.env.NODE_ENV === 'production'

// ── Settings ──────────────────────────────────────────────────────────────────

export interface PortalSettings {
  user_id: string
  enabled: boolean
  slug: string | null
  business_name: string | null
  logo_url: string | null
  brand_color: string
  welcome_text: string | null
  support_phone: string | null
  support_email: string | null
  sections: SectionMap
  allow_ticket_create: boolean
  instance_id: string | null
  session_days: number
  custom_domain: string | null
  default_language: string | null
  created_at?: string
  updated_at?: string
}

export function defaultSettings(userId: string): PortalSettings {
  return {
    user_id: userId, enabled: false, slug: null, business_name: null, logo_url: null, brand_color: '#12B5BE', welcome_text: null,
    support_phone: null, support_email: null, sections: parseSections(null), allow_ticket_create: true, instance_id: null,
    session_days: 30, custom_domain: null, default_language: null,
  }
}

export async function loadSettings(db: DB, userId: string): Promise<PortalSettings> {
  const row = check(await db.from('portal_settings').select('*').eq('user_id', userId).maybeSingle()) as Record<string, unknown> | null
  if (!row) return defaultSettings(userId)
  return { ...defaultSettings(userId), ...row, sections: parseSections(row.sections) } as PortalSettings
}

// ── Plan ──────────────────────────────────────────────────────────────────────

export async function portalPlan(userId: string): Promise<{ allowed: boolean; plan: Record<string, unknown> | null }> {
  const plan = await getUserPlanOrThrow(userId)
  // No Free plan configured at all → not limited (like checkPlanFeature).
  return { allowed: !plan || plan.allow_customer_portal === true, plan }
}

export interface DashCtx { user: JWTPayload; db: DB; userId: string; actorId: string; allowed: boolean; plan: Record<string, unknown> | null }

/** requireMemberAccess('portal') + plan lookup (the caller decides what a locked plan may still read). */
export async function requirePortalAdmin(req: NextApiRequest, res: NextApiResponse, opts: { write?: boolean } = {}): Promise<DashCtx | null> {
  const user = await requireMemberAccess(req, res, 'portal', opts)
  if (!user) return null
  try {
    const p = await portalPlan(user.userId)
    return { user, db: supabaseAdmin(), userId: user.userId, actorId: user.actualUserId || user.userId, allowed: p.allowed, plan: p.plan }
  } catch (e) {
    console.error('[portal] plan lookup failed:', (e as Error)?.message)
    res.status(503).json({ error: 'Service unavailable' })
    return null
  }
}

export const planLocked = (res: NextApiResponse) =>
  res.status(403).json({ error: 'Your plan does not include the customer portal', code: 'plan_feature', feature: 'allow_customer_portal', upgrade_required: true })

// ── Public portal (by slug) ──────────────────────────────────────────────────

export interface PublicPortal {
  userId: string
  settings: PortalSettings
  sections: SectionMap
}

/** The live portal for a slug, or null (unknown, disabled, or not in the plan). */
export async function portalBySlug(db: DB, slug: string): Promise<PublicPortal | null> {
  if (!PORTAL_SLUG_RE.test(slug)) return null
  const row = check(await db.from('portal_settings').select('*').eq('slug', slug).maybeSingle()) as Record<string, unknown> | null
  if (!row || row.enabled !== true) return null
  const settings = { ...defaultSettings(String(row.user_id)), ...row, sections: parseSections(row.sections) } as PortalSettings
  const { allowed, plan } = await portalPlan(settings.user_id)
  if (!allowed) return null
  const { data: owner } = await db.from('users').select('is_active').eq('id', settings.user_id).maybeSingle()
  if ((owner as { is_active?: boolean } | null)?.is_active === false) return null
  return { userId: settings.user_id, settings, sections: effectiveSections(settings.sections, plan) }
}

/** What the public page may show before sign-in (no customer data). */
export function brandingOut(p: PublicPortal) {
  const s = p.settings
  return {
    slug: s.slug, business_name: s.business_name, logo_url: s.logo_url, brand_color: s.brand_color, welcome_text: s.welcome_text,
    support_phone: s.support_phone, support_email: s.support_email, default_language: s.default_language,
    sections: p.sections, allow_ticket_create: s.allow_ticket_create,
  }
}

// ── Sign-in with a WhatsApp code ─────────────────────────────────────────────

async function loadGuard(db: DB, userId: string, phone: string): Promise<Guard> {
  const row = check(await db.from('portal_login_guards').select('otp_id, sends, send_window_at, failures, locked_until').eq('user_id', userId).eq('phone', phone).maybeSingle())
  return (row as Guard | null) || emptyGuard()
}

async function saveGuard(db: DB, userId: string, phone: string, g: Guard) {
  check(await db.from('portal_login_guards').upsert({ user_id: userId, phone, ...g, updated_at: new Date().toISOString() }, { onConflict: 'user_id,phone' }))
}

async function findCustomer(db: DB, userId: string, phone: string): Promise<{ id: string; phone: string; name: string | null } | null> {
  const rows = check(await db.from('contacts').select('id, phone, name, is_blocked').eq('user_id', userId).in('phone', phoneForms(phone)).limit(2)) as { id: string; phone: string; name: string | null; is_blocked?: boolean }[] | null
  const c = (rows || []).find(r => !r.is_blocked)
  return c ? { id: c.id, phone: c.phone, name: c.name } : null
}

async function hasConnectedNumber(db: DB, userId: string, instanceId: string | null): Promise<boolean> {
  let q = db.from('whatsapp_instances').select('id').eq('user_id', userId).eq('status', 'connected')
  if (instanceId) q = q.eq('id', instanceId)
  const { data } = await q.limit(1)
  return !!data?.length
}

/** The customer is not told, so the account is: Activity, and a warning on the portal page. Account-wide problems once an hour. */
async function codeFailed(db: DB, userId: string, contactId: string | null, reason: string, detail: { error?: string; templates?: string[] } = {}) {
  if (!contactId && !(await hitRateLimit(`portal-code-failed:${userId}:${reason}`, 1, 3600))) return
  await logActivity(db, userId, contactId, 'code_failed', { reason, ...(detail.error ? { error: String(detail.error).slice(0, 300) } : {}), ...(detail.templates ? { templates: detail.templates.slice(0, 5) } : {}) })
}

export interface CodeProblem { at: string; count: number; reason: string; error: string | null; templates: string[] }

/** Sign-in codes that could not be sent in the last 7 days, unless a customer signed in after the last of them. */
export async function codeProblem(db: DB, userId: string): Promise<CodeProblem | null> {
  const since = new Date(Date.now() - 7 * 86400_000).toISOString()
  const of = (kind: ActivityKind, opts?: { count: 'exact' }) => db.from('portal_activity').select('meta, created_at', opts).eq('user_id', userId).eq('kind', kind).gte('created_at', since).order('created_at', { ascending: false }).limit(1)
  const [failed, login] = await Promise.all([of('code_failed', { count: 'exact' }), of('login')])
  const last = failed.data?.[0] as { meta: { reason?: string; error?: string; templates?: string[] } | null; created_at: string } | undefined
  if (!last || (login.data?.[0] && login.data[0].created_at > last.created_at)) return null
  return { at: last.created_at, count: failed.count || 1, reason: last.meta?.reason || 'internal', error: last.meta?.error || null, templates: last.meta?.templates || [] }
}

export type RequestCodeResult =
  | { ok: true }
  | { ok: false; status: number; code: 'invalid_phone' | 'locked' | 'too_many_codes' | 'rate_limited' | 'unavailable'; retryAfter?: number }

/**
 * Send a sign-in code to a customer's WhatsApp from the ACCOUNT's own number
 * (lib/otp.ts sendOTP, the tenant OTP path). The answer is the same whether
 * or not the number is a customer of this account (no enumeration).
 */
export async function requestCode(db: DB, portal: PublicPortal, rawPhone: string, ip: string): Promise<RequestCodeResult> {
  const phone = phoneDigits(rawPhone)
  if (!validPhone(phone)) return { ok: false, status: 400, code: 'invalid_phone' }
  if (!(await hitRateLimit(`portal-otp-ip:${portal.userId}:${ip}`, 10, 15 * 60))) return { ok: false, status: 429, code: 'rate_limited', retryAfter: 900 }
  if (!(await hitRateLimit(`portal-otp-acct:${portal.userId}`, 200, 60 * 60))) return { ok: false, status: 429, code: 'rate_limited', retryAfter: 3600 }
  const now = Date.now()
  const g = await loadGuard(db, portal.userId, phone)
  const allowed = canSend(g, now)
  if (!allowed.ok) return { ok: false, status: 429, code: allowed.code, retryAfter: allowed.retryAfter }
  // Account-wide problem (no connected number): same answer for every number.
  if (!(await hasConnectedNumber(db, portal.userId, portal.settings.instance_id))) { await codeFailed(db, portal.userId, null, 'no_instance'); return { ok: false, status: 503, code: 'unavailable' } }

  if (!(await hitRateLimit(`portal-otp-phone:${portal.userId}:${phone}:1m`, 1, 60))) return { ok: false, status: 429, code: 'too_many_codes', retryAfter: 60 }

  const customer = await findCustomer(db, portal.userId, phone)
  let otpId: string | null = null
  if (customer) {
    // Same guard as POST /api/v1/otp: the code counts toward the plan's message
    // limit and blocked numbers get nothing. A marketing opt-out does NOT stop a
    // sign-in code the customer asked for (it is not marketing).
    const guard = await checkSendAllowed(portal.userId, customer.phone)
    if (!guard.allowed && (guard.code === 'plan_limit' || guard.code === 'budget_cap' || guard.code === 'account_suspended')) { await codeFailed(db, portal.userId, null, guard.code); return { ok: false, status: 503, code: 'unavailable' } }
    if (!guard.allowed && guard.code === 'blocked') {
      await saveGuard(db, portal.userId, phone, afterSend(g, now, null))
      return { ok: true }
    }
    try {
      const r = await sendOTP({
        userId: portal.userId, phone: phoneDigits(customer.phone), purpose: 'login',
        instanceId: portal.settings.instance_id || undefined, brandName: portal.settings.business_name || undefined, source: 'portal',
      })
      otpId = r.otpId
    } catch (e) {
      // Not reported to the caller (it would tell who is a customer).
      console.error('[portal] code not sent:', e instanceof OtpSendError ? e.code : (e as Error)?.message)
      const known = e instanceof OtpSendError ? e : null
      await codeFailed(db, portal.userId, customer.id, known?.code || 'internal', known?.detail)
    }
  }
  await saveGuard(db, portal.userId, phone, afterSend(g, now, otpId))
  return { ok: true }
}

export type VerifyResult =
  | { ok: true; token: string; maxAge: number; contactId: string }
  | { ok: false; status: number; code: 'invalid_phone' | 'invalid_code' | 'locked' | 'rate_limited'; attemptsLeft?: number; retryAfter?: number }

export async function verifyCode(db: DB, portal: PublicPortal, rawPhone: string, code: string, meta: { ip: string; userAgent: string }): Promise<VerifyResult> {
  const phone = phoneDigits(rawPhone)
  if (!validPhone(phone)) return { ok: false, status: 400, code: 'invalid_phone' }
  if (!(await hitRateLimit(`portal-verify-ip:${portal.userId}:${meta.ip}`, 30, 15 * 60))) return { ok: false, status: 429, code: 'rate_limited', retryAfter: 900 }
  const now = Date.now()
  let g = await loadGuard(db, portal.userId, phone)
  const locked = lockedFor(g, now)
  if (locked) return { ok: false, status: 429, code: 'locked', retryAfter: locked }

  const clean = String(code || '').replace(/\s+/g, '')
  let valid = false
  if (g.otp_id && /^\d{4,8}$/.test(clean)) {
    const r = await verifyOTP({ otpId: g.otp_id, otp: clean, userId: portal.userId })
    valid = r.valid
  }
  const customer = valid ? await findCustomer(db, portal.userId, phone) : null
  if (!valid || !customer) {
    g = afterFailure(g, now)
    await saveGuard(db, portal.userId, phone, g)
    const lockedNow = lockedFor(g, now)
    if (lockedNow) return { ok: false, status: 429, code: 'locked', retryAfter: lockedNow }
    return { ok: false, status: 400, code: 'invalid_code', attemptsLeft: attemptsLeft(g) }
  }
  await saveGuard(db, portal.userId, phone, afterSuccess(g))

  const token = newPortalToken()
  const maxAge = portal.settings.session_days * 86400
  check(await db.from('portal_sessions').insert({
    user_id: portal.userId, contact_id: customer.id, phone, token_hash: sha256(token),
    ip: meta.ip.slice(0, 64), user_agent: meta.userAgent.slice(0, 300),
    expires_at: new Date(now + maxAge * 1000).toISOString(), last_seen_at: new Date(now).toISOString(),
  }))
  await logActivity(db, portal.userId, customer.id, 'login')
  return { ok: true, token, maxAge, contactId: customer.id }
}

export function setSessionCookie(res: NextApiResponse, slug: string, token: string, maxAge: number) {
  appendSetCookie(res, portalCookie(slug, token, maxAge, secureCookies()))
}

export function clearSessionCookie(res: NextApiResponse, slug: string) {
  appendSetCookie(res, clearPortalCookie(slug, secureCookies()))
}

// ── Session check for every signed-in portal request ─────────────────────────

export interface PortalCtx { db: DB; portal: PublicPortal; scope: PortalScope; sessionId: string }

/**
 * Resolves the portal by slug and the customer's session cookie. The session
 * must belong to THIS account (a cookie from another portal never works), be
 * unexpired and unrevoked, and its contact must still exist in the account.
 */
export async function requirePortalSession(req: NextApiRequest, res: NextApiResponse): Promise<PortalCtx | null> {
  res.setHeader('Cache-Control', 'no-store')
  const slug = String(req.query.slug || '')
  const db = supabaseAdmin()
  const portal = await portalBySlug(db, slug)
  if (!portal) { res.status(404).json({ error: 'Not found' }); return null }
  const token = req.cookies?.[PORTAL_COOKIE] || ''
  if (!PORTAL_TOKEN_RE.test(token)) { res.status(401).json({ error: 'Sign in again', code: 'signed_out' }); return null }
  const s = check(await db.from('portal_sessions').select('id, user_id, contact_id, phone, expires_at, revoked_at, last_seen_at')
    .eq('token_hash', sha256(token)).maybeSingle()) as { id: string; user_id: string; contact_id: string; phone: string; expires_at: string; revoked_at: string | null; last_seen_at: string | null } | null
  const now = Date.now()
  if (!s || !sessionUsable(s, portal.userId, now)) { clearSessionCookie(res, slug); res.status(401).json({ error: 'Sign in again', code: 'signed_out' }); return null }
  const { data: contact } = await db.from('contacts').select('id').eq('user_id', portal.userId).eq('id', s.contact_id).maybeSingle()
  if (!contact) { res.status(401).json({ error: 'Sign in again', code: 'signed_out' }); return null }
  if (!s.last_seen_at || now - Date.parse(s.last_seen_at) > 5 * 60_000) {
    await db.from('portal_sessions').update({ last_seen_at: new Date(now).toISOString() }).eq('id', s.id)
  }
  return { db, portal, sessionId: s.id, scope: { userId: portal.userId, contactId: s.contact_id, phone: s.phone } }
}

export async function revokeSession(db: DB, userId: string, id: string) {
  await db.from('portal_sessions').update({ revoked_at: new Date().toISOString() }).eq('user_id', userId).eq('id', id).is('revoked_at', null)
}

/** End every portal session of one customer (dashboard or API). Returns how many ended. */
export async function revokeCustomerSessions(db: DB, userId: string, by: { contactId?: string; phone?: string }): Promise<number> {
  let q = db.from('portal_sessions').update({ revoked_at: new Date().toISOString() }).eq('user_id', userId).is('revoked_at', null)
  if (by.contactId) q = q.eq('contact_id', by.contactId)
  else if (by.phone) q = q.eq('phone', phoneDigits(by.phone))
  else return 0
  const { data } = await q.select('id')
  return data?.length || 0
}

// ── Activity ──────────────────────────────────────────────────────────────────

export type ActivityKind = 'login' | 'ticket_created' | 'ticket_reply' | 'appointment_cancelled' | 'profile_updated' | 'consent_changed' | 'file_downloaded' | 'code_failed'

export async function logActivity(db: DB, userId: string, contactId: string | null, kind: ActivityKind, meta: Record<string, unknown> = {}) {
  const { error } = await db.from('portal_activity').insert({ user_id: userId, contact_id: contactId, kind, meta })
  if (error) console.error('[portal] activity insert failed:', error.message)
  await auditPortalAction({ userId, contactId, kind, meta })
}

export const clientMeta = (req: NextApiRequest) => ({ ip: getClientIp(req), userAgent: String(req.headers['user-agent'] || '') })
