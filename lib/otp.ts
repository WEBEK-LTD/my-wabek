import { smartSend, smartSendWAWeb, isInWindow, phoneVariants } from '@/lib/wa-smart-send'
import { supabaseAdmin } from './supabase'
import { sendOtpTemplate } from './otp-template'
import { createHash, createHmac } from 'crypto'
import { randomDigits, safeEqual, getJwtSecret } from './security'
import { isMissingDbObject, warnMissingOnce } from './db-compat'
import { clearRateLimit, hitRateLimit } from './middleware'

export const MAX_OTP_ATTEMPTS = 5

function sha256(v: string): string {
  return createHash('sha256').update(v).digest('hex')
}

// ── Code hashing ──────────────────────────────────────────────────────────────
// A 6-digit code has only 10^6 values, so a plain SHA-256 in a leaked table
// is reversed instantly. Codes are stored as HMAC-SHA256 with a server-side
// key (OTP_HASH_SECRET, else derived from the JWT signing secret), marked
// with an "h1:" prefix. Older rows (plain SHA-256, no prefix) still verify
// until they expire.
const HMAC_PREFIX = 'h1:'

function otpHmacKey(): string | null {
  if (process.env.OTP_HASH_SECRET) return process.env.OTP_HASH_SECRET
  const jwt = getJwtSecret()
  return jwt ? createHmac('sha256', jwt).update('wabek-otp-v1').digest('hex') : null
}

/** Stored hash of a code (HMAC when a server secret is available). */
export function hashOtpCode(code: string): string {
  const key = otpHmacKey()
  return key ? HMAC_PREFIX + createHmac('sha256', key).update(String(code)).digest('hex') : sha256(String(code))
}

/** Whether `code` matches a stored hash (HMAC or legacy SHA-256). */
export function otpCodeMatches(code: string, stored: unknown): boolean {
  const s = typeof stored === 'string' ? stored : ''
  if (!s) return false
  if (s.startsWith(HMAC_PREFIX)) {
    const key = otpHmacKey()
    if (!key) return false
    return safeEqual(HMAC_PREFIX + createHmac('sha256', key).update(String(code)).digest('hex'), s)
  }
  return safeEqual(sha256(String(code)), s)
}

/**
 * Brand shown in the WhatsApp Web OTP text: letters, digits, spaces and
 * & ' - only (no links, no formatting), at most 40 characters. Anything else
 * is dropped, so the field cannot carry a phishing link or message.
 */
export function sanitizeOtpBrand(raw: unknown): string {
  return String(raw ?? '')
    .normalize('NFKC')
    .replace(/[^\p{L}\p{M}\p{N} &'-]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40)
    .trim()
}

/**
 * Atomically take one verification attempt on an OTP row (compare-and-set
 * on `attempts`), BEFORE the code is compared — parallel guesses can never
 * exceed MAX_OTP_ATTEMPTS. Returns the attempt number taken, 'exhausted', or
 * 'unsupported' when the attempts column does not exist (pre-027).
 */
async function takeAttempt(table: 'otp_codes' | 'otp_pending', id: string, current: unknown): Promise<number | 'exhausted' | 'unsupported'> {
  const db = supabaseAdmin()
  if (typeof current !== 'number') return 'unsupported'
  let a = current
  for (let i = 0; i < 5; i++) {
    if (a >= MAX_OTP_ATTEMPTS) return 'exhausted'
    const { data, error } = await db.from(table).update({ attempts: a + 1 })
      .eq('id', id).eq('attempts', a).eq('is_used', false).select('attempts')
    if (error) {
      if (isMissingDbObject(error)) { warnMissingOnce(`${table}.attempts`, error); return 'unsupported' }
      throw new Error(`attempt update failed: ${error.message}`)
    }
    if (data?.length) return a + 1
    const { data: row } = await db.from(table).select('attempts, is_used').eq('id', id).maybeSingle()
    if (!row || row.is_used) return 'exhausted'
    a = typeof row.attempts === 'number' ? row.attempts : a + 1
  }
  return 'exhausted'
}

/** A send failure the API can report to the caller (no internals leaked). */
export class OtpSendError extends Error {
  constructor(message: string, public code: 'no_instance' | 'template_failed' | 'outside_window' | 'send_failed' | 'internal',
    /** For the account's own pages: the sender's error, and the templates that were tried. */
    public detail: { error?: string; templates?: string[] } = {}) {
    super(message)
    this.name = 'OtpSendError'
  }
}

/** OTP lifetime in minutes (OTP_EXPIRY_MINUTES, default 10). */
export function otpExpiryMinutes(): number {
  const n = parseInt(process.env.OTP_EXPIRY_MINUTES || '', 10)
  return Number.isFinite(n) && n > 0 ? n : 10
}

const OTP_EXPIRY = otpExpiryMinutes() * 60 * 1000

export async function sendOTP(params: {
  userId: string
  phone: string
  purpose: 'verification' | 'login' | 'transaction'
  instanceId?: string
  /** Shown in the WhatsApp Web text message, e.g. the tenant's store name. */
  brandName?: string
}): Promise<{ success: boolean; otpId: string }> {
  const db = supabaseAdmin()

  const otp = randomDigits(6)
  const expiresAt = new Date(Date.now() + OTP_EXPIRY).toISOString()
  const otpHash = hashOtpCode(otp)

  // A new code replaces every earlier unused code for this number.
  const { error: invErr } = await db.from('otp_codes').update({ is_used: true })
    .eq('user_id', params.userId).in('phone', phoneVariants(params.phone)).eq('is_used', false)
  if (invErr) console.error('[otp] invalidating earlier codes failed:', invErr.message)

  const { data, error } = await db.from('otp_codes').insert({
    user_id: params.userId,
    phone: params.phone,
    otp_hash: otpHash,
    purpose: params.purpose,
    expires_at: expiresAt,
    is_used: false,
  }).select().single()

  if (error) {
    console.error('[otp] insert failed:', error.message)
    throw new OtpSendError('Failed to create OTP', 'internal')
  }

  // This is the tenant-facing OTP API (used by the tenant's own store/app), so
  // the code is always sent from the tenant's OWN number — never from the
  // platform's number. A specific instance can be requested; it must belong
  // to the tenant.
  let instance = null
  if (params.instanceId) {
    const { data: chosen } = await db
      .from('whatsapp_instances')
      .select('*')
      .eq('id', params.instanceId)
      .eq('user_id', params.userId)
      .eq('status', 'connected')
      .maybeSingle()
    instance = chosen
  }
  if (!instance) {
    const { data: allInstances } = await db
      .from('whatsapp_instances')
      .select('*')
      .eq('user_id', params.userId)
      .eq('status', 'connected')
    instance = allInstances?.find(i => i.is_default) || allInstances?.find(i => i.instance_type === 'wa_web') || allInstances?.[0]
  }
  if (!instance) {
    await db.from('otp_codes').update({ is_used: true }).eq('id', data.id)
    throw new OtpSendError('No connected WhatsApp number found for this account', 'no_instance')
  }
  try {
    await deliverOtp(instance, params.userId, params.phone, otp, sanitizeOtpBrand(params.brandName))
  } catch (e) {
    // The code never reached the user: it must not stay verifiable.
    await db.from('otp_codes').update({ is_used: true }).eq('id', data.id)
    throw e
  }
  return { success: true, otpId: data.id }
}

async function deliverOtp(instance: Record<string, any>, userId: string, phone: string, otp: string, brand: string): Promise<void> {
  const params = { userId, phone }
  const minutes = otpExpiryMinutes()
  const message = brand
    ? `*${brand}*\n\nرمز التحقق: *${otp}*\nYour verification code: *${otp}*\n\nصالح لمدة ${minutes} دقائق. لا تشاركه مع أحد.`
    : `رمز التحقق: *${otp}*\nYour verification code: *${otp}*\n\nصالح لمدة ${minutes} دقائق. لا تشاركه مع أحد.`

  // Prefer WA Web for OTP (no template restrictions)
  // Fall back to Cloud API with template if only cloud_api available
  const isWAWeb = instance.instance_type === 'wa_web'

  if (isWAWeb) {
    // OTP is a system message (bypassLimits) and is never stored in the inbox.
    const r = await smartSendWAWeb({ userId: instance.user_id || params.userId, instanceId: instance.id, to: params.phone, text: message, source: 'notification', bypassLimits: true, persist: false, logFailure: false /* the caller gets OtpSendError */ })
    if (r.error && !r.messageId) throw new OtpSendError('Failed to send OTP via WhatsApp', 'send_failed', { error: r.error })
  } else {
    // Cloud API — try template first, then text
    const { getSetting } = await import('./settings')
    const otpTemplateName = await getSetting('otp_template_name', 'wabek_otp') as string

    if (otpTemplateName) {
      const result = await sendOtpTemplate({
        phoneNumberId: instance.phone_number_id,
        accessToken:   instance.access_token,
        to:            params.phone,
        templateName:  otpTemplateName,
        code:          otp,
      })

      if (!result.sent) {
        // IMPORTANT: do NOT fall back to smartSend's generic BROADCAST template here.
        // Sending the wrong template (e.g. a marketing/broadcast message) instead of
        // the OTP code is worse than failing outright. Surface a clear error instead.
        const lastAttempt = result.attempts[result.attempts.length - 1]
        const errMsg = lastAttempt?.error || 'Unknown error'
        const triedNames = Array.from(new Set(result.attempts.map(a => a.templateName)))
        console.error('[otp] all template attempts failed:', JSON.stringify(result.attempts))
        throw new OtpSendError(`Failed to send OTP. Tried templates: ${triedNames.join(', ')}. Last error: ${errMsg}. Go to Settings → Security & OTP and set "OTP Template Name" to an Approved Authentication template that exists in your Meta Business Manager.`, 'template_failed', { error: errMsg, templates: triedNames })
      }
    } else {
      // No OTP template configured — only safe to send if within the 24h window
      // (otherwise smartSend would pick an unrelated broadcast template).
      const inWindow = await isInWindow((instance as any)?.user_id || (instance as any)?.userId || '', params.phone, (instance as any)?.id || '')
      if (!inWindow) {
        throw new OtpSendError('No OTP Template Name configured (Settings → Security & OTP) and the recipient is outside the 24h messaging window. Configure an Authentication template (e.g. "digits") to send OTP codes reliably.', 'outside_window')
      }
      const r = await smartSend({ userId: (instance as any)?.user_id || (instance as any)?.userId || '', instanceId: (instance as any)?.id || '', phoneNumberId: instance.phone_number_id, accessToken: instance.access_token, to: params.phone, text: message, source: 'notification', forceTemplate: false, bypassLimits: true, logFailure: false /* the caller gets OtpSendError */ })
      if (r.error && !r.messageId) throw new OtpSendError('Failed to send OTP via WhatsApp', 'send_failed', { error: r.error })
    }
  }
}

export async function verifyOTP(params: {
  otpId: string
  otp: string
  userId?: string // when given, the OTP must belong to this user
}): Promise<{ valid: boolean; reason?: string }> {
  const db = supabaseAdmin()
  const code = String(params.otp ?? '').trim()
  const { data } = await db.from('otp_codes').select('*').eq('id', params.otpId).maybeSingle()

  if (!data) return { valid: false, reason: 'OTP not found' }
  if (params.userId && data.user_id !== params.userId) return { valid: false, reason: 'OTP not found' }
  if (data.is_used) return { valid: false, reason: 'OTP already used' }
  if (new Date(data.expires_at) < new Date()) return { valid: false, reason: 'OTP expired' }

  // Take the attempt first (atomic), then compare.
  const attempt = await takeAttempt('otp_codes', data.id, data.attempts)
  if (attempt === 'exhausted') {
    await db.from('otp_codes').update({ is_used: true }).eq('id', params.otpId)
    return { valid: false, reason: 'Too many attempts' }
  }
  if (!/^\d{4,8}$/.test(code) || !otpCodeMatches(code, data.otp_hash)) {
    if (typeof attempt === 'number' && attempt >= MAX_OTP_ATTEMPTS) {
      await db.from('otp_codes').update({ is_used: true }).eq('id', params.otpId)
    }
    return { valid: false, reason: 'Invalid OTP' }
  }

  // Single use: only the request that flips is_used wins.
  const { data: consumed } = await db.from('otp_codes')
    .update({ is_used: true, used_at: new Date().toISOString() })
    .eq('id', params.otpId).eq('is_used', false)
    .select('id')
  if (!consumed?.length) return { valid: false, reason: 'OTP already used' }
  return { valid: true }
}

// ── Pending OTPs for login / registration / phone change (otp_pending) ────────
export type PendingOtpPurpose = 'login' | 'registration' | 'phone_change' | 'contact_email'

// ── Codes that don't exist ────────────────────────────────────────────────────
// Sign-up answers an already-registered email with an id that matches no
// account, and a real account's code can be expired or already used. Guesses
// against "no code" must look exactly like guesses against a real code: the
// first MAX_OTP_ATTEMPTS-1 wrong guesses say "invalid", then "too many
// attempts, request a new code" — until a new code is requested. Every wrong
// guess since the last send (against a real code or none) is counted in the
// rate-limit store under this key, which is cleared when a code is sent — or,
// for an id with no account, when one would have been. So the count carries
// on the same way after a real code expires as for an id that never had one.
const GHOST_WINDOW_SECONDS = 60 * 60

function ghostKey(purpose: string, userId: string): string {
  return `otp-ghost:${purpose}:${userId}`
}

/** Count one wrong guess: true → guesses left for an id without a code, false → "too many". */
async function takeGhostAttempt(purpose: string, userId: string): Promise<boolean> {
  return hitRateLimit(ghostKey(purpose, userId), MAX_OTP_ATTEMPTS - 1, GHOST_WINDOW_SECONDS)
}

/** Per-id limit on sending codes (shared by every flow that sends one). */
export const OTP_SEND_LIMIT = { max: 5, windowSeconds: 15 * 60 } as const

/**
 * The "a new code was sent" step for an id with no account behind it (or an
 * account that gets no code): counts against the same per-id send limit as
 * a real send and resets the guess counter like a new code would.
 * Returns whether a real send would have gone out (the `codeSent` flag).
 */
export async function simulatePendingOtpSend(userId: string, purpose: PendingOtpPurpose): Promise<boolean> {
  const ok = await hitRateLimit(`otp-send:${userId}`, OTP_SEND_LIMIT.max, OTP_SEND_LIMIT.windowSeconds)
  if (ok) await clearRateLimit(ghostKey(purpose, userId))
  return ok
}

/** What a person typed who signs up again for an address that was never confirmed (otp_pending.signup). */
export interface SignupAttempt { id: string; signup: { password_hash: string; name: string; phone: string | null } }

/** The newest code of a sign-up attempt with its own id; null when there is none. */
export async function findSignupAttempt(id: string): Promise<{ userId: string; attempt: SignupAttempt } | null> {
  const { data } = await supabaseAdmin().from('otp_pending').select('user_id, signup').eq('attempt_id', id)
    .order('created_at', { ascending: false }).limit(1)
  const r = data?.[0] as { user_id: string; signup: SignupAttempt['signup'] | null } | undefined
  return r?.signup ? { userId: r.user_id, attempt: { id, signup: r.signup } } : null
}

/** Create a fresh code, invalidating any earlier unused code for the same purpose. */
export async function createPendingOtp(params: {
  userId: string
  phone: string | null | undefined
  purpose: PendingOtpPurpose
  expiryMinutes: number
  attempt?: SignupAttempt
}): Promise<string> {
  const db = supabaseAdmin()
  const { attempt } = params
  let earlier = db.from('otp_pending').update({ is_used: true })
    .eq('user_id', params.userId).eq('purpose', params.purpose).eq('is_used', false)
  // Codes of somebody else's attempt for the same address stay as they are.
  if (attempt) earlier = earlier.eq('attempt_id', attempt.id)
  else if (params.purpose === 'registration') earlier = earlier.is('attempt_id', null)
  await earlier

  const code = randomDigits(6)
  const { error } = await db.from('otp_pending').insert({
    user_id: params.userId,
    phone: params.phone || '',
    otp_hash: hashOtpCode(code),
    purpose: params.purpose,
    ...(attempt ? { attempt_id: attempt.id, signup: attempt.signup } : {}),
    expires_at: new Date(Date.now() + params.expiryMinutes * 60 * 1000).toISOString(),
  })
  if (error) {
    console.error('[otp] pending insert failed:', error.message)
    throw new Error('Failed to create verification code')
  }
  await clearRateLimit(ghostKey(params.purpose, attempt?.id || params.userId))
  return code
}

const PENDING_MESSAGES = {
  not_found: 'Code expired or not found. Request a new one.',
  exhausted: 'Too many attempts. Request a new code.',
  invalid: 'Invalid verification code',
  used: 'Code already used. Request a new one.',
} as const
export type PendingOtpFailure = keyof typeof PENDING_MESSAGES

/**
 * Verify a pending code: attempts counter, invalidation after 5 failures,
 * single use. Failures carry `reason`; 'exhausted' means "request a new code".
 * A user id with no code (or no account at all) fails exactly like a real
 * code: MAX_OTP_ATTEMPTS-1 × not_found, then exhausted until a new code.
 */
export async function verifyPendingOtp(params: {
  userId: string
  purpose: PendingOtpPurpose
  otp: unknown
  phone?: string
  /** `userId` is the id of a sign-up attempt. */
  attempt?: boolean
}): Promise<{ ok: true } | { ok: false; error: string; reason: PendingOtpFailure }> {
  const fail = (reason: PendingOtpFailure) => ({ ok: false as const, error: PENDING_MESSAGES[reason], reason })
  const db = supabaseAdmin()
  // The newest unexpired code, used or not: a code locked by too many wrong
  // guesses keeps answering "too many attempts" until a new one is sent.
  let q = db.from('otp_pending')
    .select('*')
    .eq(params.attempt ? 'attempt_id' : 'user_id', params.userId)
    .eq('purpose', params.purpose)
    .gt('expires_at', new Date().toISOString())
  if (params.phone !== undefined) q = q.eq('phone', params.phone)
  if (params.purpose === 'registration' && !params.attempt) q = q.is('attempt_id', null)
  const { data: pending } = await q.order('created_at', { ascending: false }).limit(1)

  const rec = pending?.[0]
  if (!rec || rec.is_used) {
    if (rec && typeof rec.attempts === 'number' && rec.attempts >= MAX_OTP_ATTEMPTS) return fail('exhausted')
    return (await takeGhostAttempt(params.purpose, params.userId)) ? fail('not_found') : fail('exhausted')
  }

  const attempt = await takeAttempt('otp_pending', rec.id, rec.attempts)
  if (attempt === 'exhausted') {
    await Promise.all([
      db.from('otp_pending').update({ is_used: true }).eq('id', rec.id),
      takeGhostAttempt(params.purpose, params.userId),
    ])
    return fail('exhausted')
  }

  const code = typeof params.otp === 'string' || typeof params.otp === 'number' ? String(params.otp).trim() : ''
  if (!/^\d{4,8}$/.test(code) || !otpCodeMatches(code, rec.otp_hash)) {
    const last = typeof attempt === 'number' && attempt >= MAX_OTP_ATTEMPTS
    await Promise.all([
      last ? db.from('otp_pending').update({ is_used: true }).eq('id', rec.id) : null,
      takeGhostAttempt(params.purpose, params.userId),
    ])
    return fail(last ? 'exhausted' : 'invalid')
  }

  const { data: consumed } = await db.from('otp_pending')
    .update({ is_used: true }).eq('id', rec.id).eq('is_used', false).select('id')
  if (!consumed?.length) return fail('used')
  return { ok: true }
}
