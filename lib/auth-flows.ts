// Shared steps of the sign-in / sign-up flows (password, Google / Facebook /
// GitHub, magic link): the account-verification code sent by email, two-step
// verification (users.otp_mode), "trust this device", finishing a sign-in and
// the password-reset link.
import type { NextApiRequest, NextApiResponse } from 'next'
import { createHash, randomBytes } from 'crypto'
import { supabaseAdmin } from './supabase'
import { appendSetCookie, issueSession } from './auth'
import { hitRateLimit, logAction, getClientIp } from './middleware'
import { getSetting } from './settings'
import { sendOtpCode } from './otp-sender'
import { createPendingOtp } from './otp'

export interface FlowUser {
  id: string
  email: string
  name?: string | null
  role: string
  phone?: string | null
  otp_mode?: string | null
  language?: string | null
  token_version?: number | null
}

export function getDeviceName(req: NextApiRequest): string {
  const ua = String(req.headers['user-agent'] || '')
  if (ua.includes('Mobile')) return 'Mobile Browser'
  if (ua.includes('Chrome')) return 'Chrome Browser'
  if (ua.includes('Firefox')) return 'Firefox Browser'
  if (ua.includes('Safari')) return 'Safari Browser'
  return 'Unknown Device'
}

export function maskPhone(p: string): string {
  return p.replace(/(\d{2})\d+(\d{4})/, '$1****$2')
}

export function maskEmail(e: string): string {
  const [local, domain] = String(e || '').split('@')
  return `${(local || '').slice(0, 2)}***@${domain || ''}`
}

async function otpExpiry(): Promise<number> {
  return Number(await getSetting('otp_expiry_minutes', 10)) || 10
}

// ── Trusted devices ("Trust this device for 30 days") ─────────────────────────
// Browsers: a random 256-bit token in an HttpOnly cookie, set by the server
// when the person ticks "trust this device". Only its hash is stored, and the
// browser never chooses it (the old client-computed fingerprint was a 32-bit
// hash of public browser properties and could be reproduced by anyone).
// Mobile app: its random per-install id (`ios-<16 hex>`, kept in the app's
// secure storage), also stored hashed.
const DEVICE_COOKIE = 'wabek_device'
const TRUST_DAYS = 30
const DEVICE_TOKEN_RE = /^[0-9a-f]{64}$/
const APP_DEVICE_ID_RE = /^[a-z]{2,12}-[0-9a-f]{16}$/

function deviceHash(v: string): string {
  return createHash('sha256').update(`wabek-device:${v}`).digest('hex')
}

function appDeviceId(raw: unknown): string | null {
  return typeof raw === 'string' && APP_DEVICE_ID_RE.test(raw) ? raw : null
}

function deviceCookieToken(req: NextApiRequest): string | null {
  const v = req.cookies?.[DEVICE_COOKIE]
  return typeof v === 'string' && DEVICE_TOKEN_RE.test(v) ? v : null
}

/** Values of trusted_devices.device_fingerprint that identify the caller's device. */
function deviceKeys(req: NextApiRequest, rawAppId: unknown): string[] {
  const keys: string[] = []
  const tok = deviceCookieToken(req)
  if (tok) keys.push(deviceHash(tok))
  const app = appDeviceId(rawAppId)
  // Rows trusted by the app before ids were hashed hold the id itself.
  if (app) keys.push(deviceHash(app), app)
  return keys
}

/** Whether this device was trusted by `userId` within the last 30 days. */
export async function isTrustedDevice(userId: string, req: NextApiRequest, rawAppId?: unknown): Promise<boolean> {
  const keys = deviceKeys(req, rawAppId)
  if (!keys.length) return false
  const db = supabaseAdmin()
  const now = new Date().toISOString()
  const { data } = await db.from('trusted_devices')
    .select('id').eq('user_id', userId).in('device_fingerprint', keys).gt('expires_at', now).limit(1)
  const row = data?.[0]
  if (!row) return false
  await db.from('trusted_devices').update({ last_used_at: now }).eq('id', row.id)
  return true
}

/** Trust the caller's device for 30 days: one row per (user, device), updated in place. */
export async function trustDevice(req: NextApiRequest, res: NextApiResponse, userId: string, rawAppId?: unknown): Promise<void> {
  const app = appDeviceId(rawAppId)
  let fp: string
  if (app) {
    fp = deviceHash(app)
  } else {
    const tok = deviceCookieToken(req) || randomBytes(32).toString('hex')
    appendSetCookie(res, `${DEVICE_COOKIE}=${tok}; HttpOnly; Path=/api/auth; Max-Age=${TRUST_DAYS * 24 * 60 * 60}; SameSite=Lax${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`)
    fp = deviceHash(tok)
  }

  const db = supabaseAdmin()
  const now = new Date()
  const fields = {
    device_name: getDeviceName(req),
    ip_address: getClientIp(req),
    user_agent: String(req.headers['user-agent'] || '').slice(0, 500),
    trusted_at: now.toISOString(),
    last_used_at: now.toISOString(),
    expires_at: new Date(now.getTime() + TRUST_DAYS * 24 * 60 * 60 * 1000).toISOString(),
  }
  try {
    const { data: found } = await db.from('trusted_devices')
      .select('id').eq('user_id', userId).eq('device_fingerprint', fp).limit(1)
    if (found?.[0]) {
      await db.from('trusted_devices').update(fields).eq('id', found[0].id)
    } else {
      const { error } = await db.from('trusted_devices').insert({ user_id: userId, device_fingerprint: fp, ...fields })
      // A parallel request inserted the same device first (unique index, migration 046).
      if (error && !/duplicate|unique/i.test(error.message || '')) console.error('[auth] trust device failed:', error.message)
    }
    // The app's un-hashed legacy row for this install is replaced by the hashed one.
    if (app) await db.from('trusted_devices').delete().eq('user_id', userId).eq('device_fingerprint', app)
  } catch (e) {
    console.error('[auth] trust device error:', e)
  }
}

// ── Two-step verification ─────────────────────────────────────────────────────
export type FlowResponse = { status: number; body: Record<string, unknown> }

/**
 * Two-step verification for every way of signing in (password, OAuth, magic
 * link). When the account's otp_mode asks for a code on this sign-in the code
 * is sent and the response to return is described; null → no code needed.
 */
export async function requireSecondFactor(req: NextApiRequest, user: FlowUser, opts: { appDeviceId?: unknown } = {}): Promise<FlowResponse | null> {
  const otpMode = user.otp_mode || 'disabled'
  if (otpMode !== 'always' && otpMode !== 'new_device') return null
  if (otpMode === 'new_device' && await isTrustedDevice(user.id, req, opts.appDeviceId)) return null

  if (!(await hitRateLimit(`otp-send:${user.id}`, 5, 15 * 60))) {
    return { status: 429, body: { error: 'Too many verification codes requested. Please try again later.', code: 'otp_rate_limited' } }
  }
  const expiryMinutes = await otpExpiry()
  const otp = await createPendingOtp({ userId: user.id, phone: user.phone, purpose: 'login', expiryMinutes })
  // No phone (or WhatsApp unavailable) → email. Never skip 2FA silently.
  const sent = await sendOtpCode({
    code: otp,
    phone: user.phone,
    email: user.email,
    name: user.name,
    whatsappMessage: `🔐 *WABEK Login Verification*\n\nYour login code: *${otp}*\n\nDevice: ${getDeviceName(req)}\n\n⏱️ Expires in ${expiryMinutes} minutes.\n\nIf this wasn't you, change your password immediately!`,
    purpose: 'login',
    lang: user.language,
    expiryMinutes,
    device: getDeviceName(req),
  })
  if (!sent.sent) {
    return { status: 503, body: { error: 'Could not send your verification code. Please try again later or contact support.', code: 'otp_unavailable' } }
  }
  return {
    status: 200,
    body: {
      success: false,
      requiresOtp: true,
      userId: user.id,
      method: sent.method,
      phone: sent.method === 'whatsapp' && user.phone ? maskPhone(user.phone) : undefined,
      email: sent.method === 'email' ? maskEmail(user.email) : undefined,
      message: sent.method === 'whatsapp' ? 'Verification code sent to your WhatsApp' : 'Verification code sent to your email',
    },
  }
}

/** Issue the session and record the sign-in. Returns the session token. */
export async function completeSignIn(req: NextApiRequest, res: NextApiResponse, user: FlowUser, action = 'login'): Promise<string> {
  const ip = getClientIp(req)
  const token = await issueSession(res, user)
  await logAction({ userId: user.id, action, ipAddress: ip })
  await supabaseAdmin().from('users').update({
    last_login_at: new Date().toISOString(),
    last_login_ip: ip,
    last_login_device: getDeviceName(req),
  }).eq('id', user.id)
  return token
}

// ── Account verification (email ownership) ────────────────────────────────────
/**
 * Send the account-verification code to the account's EMAIL address only —
 * never to WhatsApp: the code is what proves the person owns the address.
 * `limited` → not sent because of the per-account send limit.
 */
export async function sendVerificationCode(user: { id: string; email: string; name?: string | null }, lang?: string | null): Promise<{ sent: boolean; limited?: boolean }> {
  if (!(await hitRateLimit(`otp-send:${user.id}`, 5, 15 * 60))) return { sent: false, limited: true }
  const expiryMinutes = await otpExpiry()
  const otp = await createPendingOtp({ userId: user.id, phone: null, purpose: 'registration', expiryMinutes })
  const r = await sendOtpCode({
    code: otp,
    phone: null,
    email: user.email,
    name: user.name,
    whatsappMessage: '',
    purpose: 'verification',
    lang,
    expiryMinutes,
  })
  if (!r.sent) console.warn('[auth] verification email could not be sent for user', user.id)
  return { sent: r.sent }
}

// ── Password reset link ───────────────────────────────────────────────────────
/**
 * Create a one-hour reset link (only the newest one is valid) and email it.
 * Sent to the email address only: an unverified phone number must never
 * receive a link that takes over the account.
 */
export async function sendPasswordResetLink(user: { id: string; email: string; name?: string | null }): Promise<boolean> {
  const db = supabaseAdmin()
  await db.from('system_logs').delete().eq('action', 'password_reset_token').eq('user_id', user.id)

  const token = randomBytes(32).toString('hex')
  const tokenHash = createHash('sha256').update(token).digest('hex')
  const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString()
  await db.from('system_logs').insert({
    user_id: user.id,
    action: 'password_reset_token',
    resource: 'token_hash',
    resource_id: tokenHash,
    details: { expires_at: expiresAt },
  })

  const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://waabek.com'
  const resetUrl = `${appUrl}/auth/reset-password?token=${token}`
  const { renderEmail, getUserEmailLang } = await import('./email-templates')
  const { sendEmail } = await import('./email')
  const mail = await renderEmail('password_reset', await getUserEmailLang(user.id), { name: user.name || '', url: resetUrl })
  const sent = await sendEmail({ to: user.email, subject: mail.subject, html: mail.html, text: mail.text })
  if (!sent) console.warn('[auth] password reset email could not be sent for user', user.id)
  return sent
}

// ── Safe post-sign-in destination ─────────────────────────────────────────────
/** Only same-site relative paths (no protocol-relative //evil.com or /\evil.com). */
export function safeRedirectPath(v: unknown, fallback = '/dashboard'): string {
  return typeof v === 'string' && v.length <= 512 && /^\/(?![\/\\])[^\\\s]*$/.test(v) ? v : fallback
}

// ── OAuth sign-in (Google / Facebook / GitHub through Supabase, PKCE) ──────────
// /api/auth/oauth/<provider> starts a PKCE flow: the code verifier stays in an
// HttpOnly cookie of THIS browser, and /api/auth/oauth/callback can only turn
// the returned ?code= into a session with that verifier. A code (or a link)
// obtained for another account in another browser can't be used to sign a
// victim's browser in (login CSRF). The cookie also carries where to go next.
const OAUTH_COOKIE = 'wabek_oauth'
const OAUTH_COOKIE_PATH = '/api/auth/oauth'
export const OAUTH_STORAGE_KEY = 'wabek-oauth'
const OAUTH_MAX_AGE = 10 * 60

export interface OAuthState { v: string; r: string; p: string; t: number }

/** In-memory storage for a server-side Supabase client (holds the PKCE verifier). */
export function memoryAuthStorage(initial: Record<string, string> = {}) {
  const items: Record<string, string> = { ...initial }
  return {
    items,
    storage: {
      getItem: (k: string) => (k in items ? items[k] : null),
      setItem: (k: string, v: string) => { items[k] = v },
      removeItem: (k: string) => { delete items[k] },
    },
  }
}

function oauthCookie(value: string, maxAge: number): string {
  return `${OAUTH_COOKIE}=${value}; HttpOnly; Path=${OAUTH_COOKIE_PATH}; Max-Age=${maxAge}; SameSite=Lax${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`
}

export function setOAuthStateCookie(res: NextApiResponse, state: OAuthState): void {
  appendSetCookie(res, oauthCookie(Buffer.from(JSON.stringify(state)).toString('base64url'), OAUTH_MAX_AGE))
}

/** Read and clear the OAuth state cookie. null → missing, malformed or expired. */
export function takeOAuthStateCookie(req: NextApiRequest, res: NextApiResponse): OAuthState | null {
  appendSetCookie(res, oauthCookie('', 0))
  const raw = req.cookies?.[OAUTH_COOKIE]
  if (typeof raw !== 'string' || !raw || raw.length > 4096) return null
  try {
    const s = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as Partial<OAuthState>
    if (typeof s.v !== 'string' || !s.v || typeof s.p !== 'string' || typeof s.t !== 'number') return null
    if (Date.now() - s.t > OAUTH_MAX_AGE * 1000) return null
    return { v: s.v, p: s.p, t: s.t, r: safeRedirectPath(s.r) }
  } catch {
    return null
  }
}
