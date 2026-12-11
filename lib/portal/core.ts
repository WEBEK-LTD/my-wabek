// Customer portal — pure rules (no DB, no Next). Unit-tested in
// tests/extension-portal/portal-core.test.ts.
import { createHash, randomBytes } from 'crypto'

export const PORTAL_SECTIONS = ['orders', 'invoices', 'quotes', 'tickets', 'appointments', 'warranties', 'files', 'loyalty', 'profile'] as const
export type PortalSection = (typeof PORTAL_SECTIONS)[number]
export type SectionMap = Record<PortalSection, boolean>

/** Plan flag that must also be on for a section to show (null = always available). */
export const SECTION_PLAN_FLAG: Record<PortalSection, string | null> = {
  orders: 'allow_commerce',
  invoices: null,
  quotes: 'allow_quotes',
  tickets: 'allow_helpdesk',
  appointments: 'allow_appointments',
  warranties: 'allow_warranties',
  files: 'allow_contact_files',
  loyalty: 'allow_loyalty',
  profile: null,
}

export function parseSections(raw: unknown): SectionMap {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {}
  const out = {} as SectionMap
  for (const s of PORTAL_SECTIONS) out[s] = src[s] === undefined ? true : src[s] === true
  return out
}

/** Sections the customer sees: enabled in settings AND included in the owner's plan. */
export function effectiveSections(settings: SectionMap, plan: Record<string, unknown> | null): SectionMap {
  const out = {} as SectionMap
  for (const s of PORTAL_SECTIONS) {
    const flag = SECTION_PLAN_FLAG[s]
    out[s] = settings[s] && (!flag || !plan || plan[flag] === true)
  }
  return out
}

// ── Slugs, phones, branding ──────────────────────────────────────────────────

export const PORTAL_SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{1,46}[a-z0-9])$/
const RESERVED_SLUGS = new Set(['api', 'admin', 'login', 'logout', 'static', 'assets', 'portal', 'www', 'help', 'support', 'dashboard'])

export function normalizeSlug(v: unknown): string {
  return String(v ?? '').toLowerCase().normalize('NFKD').replace(/[^\x00-\x7f]/g, '')
    .replace(/[^a-z0-9-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 48)
}

export function slugError(slug: string): 'invalid' | 'reserved' | null {
  if (!PORTAL_SLUG_RE.test(slug)) return 'invalid'
  if (RESERVED_SLUGS.has(slug)) return 'reserved'
  return null
}

/** Digits only (no "+", no 00 prefix). */
export function phoneDigits(v: unknown): string {
  let d = String(v ?? '').replace(/[^\d]/g, '')
  if (d.startsWith('00')) d = d.slice(2)
  return d
}

export const validPhone = (d: string) => /^\d{8,15}$/.test(d)

/** The ways a number may be stored in older rows: digits and +digits. */
export function phoneForms(d: string): string[] {
  return d ? [d, `+${d}`] : []
}

export const HEX_RE = /^#[0-9A-Fa-f]{6}$/

export function safeHttpsUrl(v: unknown): string | null {
  const s = String(v ?? '').trim()
  if (!s) return null
  try {
    const u = new URL(s)
    if (u.protocol !== 'https:') return null
    return u.toString().slice(0, 500)
  } catch {
    return null
  }
}

const DOMAIN_RE = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/

export interface SettingsPatch {
  enabled?: boolean
  slug?: string | null
  business_name?: string | null
  logo_url?: string | null
  brand_color?: string
  welcome_text?: string | null
  support_phone?: string | null
  support_email?: string | null
  sections?: SectionMap
  allow_ticket_create?: boolean
  instance_id?: string | null
  session_days?: number
  custom_domain?: string | null
  default_language?: string | null
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const text = (v: unknown, max: number) => {
  const s = String(v ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim()
  return s ? s.slice(0, max) : null
}

/** Validate a settings body. Unknown keys are ignored; returns field errors. */
export function parseSettingsInput(body: Record<string, unknown>): { ok: true; patch: SettingsPatch } | { ok: false; errors: { field: string; code: string }[] } {
  const patch: SettingsPatch = {}
  const errors: { field: string; code: string }[] = []
  if (body.enabled !== undefined) patch.enabled = body.enabled === true
  if (body.slug !== undefined) {
    if (body.slug === null || body.slug === '') patch.slug = null
    else {
      const s = normalizeSlug(body.slug)
      const e = slugError(s)
      if (e) errors.push({ field: 'slug', code: e })
      else patch.slug = s
    }
  }
  if (body.business_name !== undefined) patch.business_name = text(body.business_name, 120)
  if (body.welcome_text !== undefined) patch.welcome_text = text(body.welcome_text, 600)
  if (body.logo_url !== undefined) {
    if (body.logo_url === null || body.logo_url === '') patch.logo_url = null
    else {
      const u = safeHttpsUrl(body.logo_url)
      if (!u) errors.push({ field: 'logo_url', code: 'invalid' })
      else patch.logo_url = u
    }
  }
  if (body.brand_color !== undefined) {
    if (!HEX_RE.test(String(body.brand_color))) errors.push({ field: 'brand_color', code: 'invalid' })
    else patch.brand_color = String(body.brand_color)
  }
  if (body.support_phone !== undefined) {
    const d = phoneDigits(body.support_phone)
    if (body.support_phone && !validPhone(d)) errors.push({ field: 'support_phone', code: 'invalid' })
    else patch.support_phone = d || null
  }
  if (body.support_email !== undefined) {
    const e = text(body.support_email, 200)
    if (e && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) errors.push({ field: 'support_email', code: 'invalid' })
    else patch.support_email = e
  }
  if (body.sections !== undefined) patch.sections = parseSections(body.sections)
  if (body.allow_ticket_create !== undefined) patch.allow_ticket_create = body.allow_ticket_create === true
  if (body.instance_id !== undefined) {
    if (body.instance_id === null || body.instance_id === '') patch.instance_id = null
    else if (!UUID_RE.test(String(body.instance_id))) errors.push({ field: 'instance_id', code: 'invalid' })
    else patch.instance_id = String(body.instance_id)
  }
  if (body.session_days !== undefined) {
    const n = Number(body.session_days)
    if (!Number.isInteger(n) || n < 1 || n > 90) errors.push({ field: 'session_days', code: 'invalid' })
    else patch.session_days = n
  }
  if (body.custom_domain !== undefined) {
    const d = String(body.custom_domain ?? '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '')
    if (d && !DOMAIN_RE.test(d)) errors.push({ field: 'custom_domain', code: 'invalid' })
    else patch.custom_domain = d || null
  }
  if (body.default_language !== undefined) {
    const l = body.default_language === null || body.default_language === '' ? null : String(body.default_language)
    if (l && !['en', 'ar', 'fr', 'tr'].includes(l)) errors.push({ field: 'default_language', code: 'invalid' })
    else patch.default_language = l
  }
  return errors.length ? { ok: false, errors } : { ok: true, patch }
}

// ── Login guard (rate limits + lockout per number) ───────────────────────────

export const GUARD = {
  /** Codes per number per window. */
  maxSends: 3,
  sendWindowMs: 15 * 60_000,
  /** Wrong codes before the number is locked. */
  maxFailures: 5,
  lockMs: 30 * 60_000,
} as const

export interface Guard {
  otp_id: string | null
  sends: number
  send_window_at: string | null
  failures: number
  locked_until: string | null
}

export const emptyGuard = (): Guard => ({ otp_id: null, sends: 0, send_window_at: null, failures: 0, locked_until: null })

export function lockedFor(g: Guard, now: number): number {
  const until = g.locked_until ? Date.parse(g.locked_until) : NaN
  return Number.isFinite(until) && until > now ? Math.ceil((until - now) / 1000) : 0
}

/** Whether a new code may be sent now. retryAfter in seconds. */
export function canSend(g: Guard, now: number): { ok: true } | { ok: false; code: 'locked' | 'too_many_codes'; retryAfter: number } {
  const locked = lockedFor(g, now)
  if (locked) return { ok: false, code: 'locked', retryAfter: locked }
  const start = g.send_window_at ? Date.parse(g.send_window_at) : NaN
  if (Number.isFinite(start) && now - start < GUARD.sendWindowMs && g.sends >= GUARD.maxSends) {
    return { ok: false, code: 'too_many_codes', retryAfter: Math.ceil((start + GUARD.sendWindowMs - now) / 1000) }
  }
  return { ok: true }
}

export function afterSend(g: Guard, now: number, otpId: string | null): Guard {
  const start = g.send_window_at ? Date.parse(g.send_window_at) : NaN
  const fresh = !Number.isFinite(start) || now - start >= GUARD.sendWindowMs
  return { ...g, otp_id: otpId, sends: fresh ? 1 : g.sends + 1, send_window_at: fresh ? new Date(now).toISOString() : g.send_window_at }
}

/** A wrong code: count it; at maxFailures lock the number and drop the code. */
export function afterFailure(g: Guard, now: number): Guard {
  const failures = (lockedFor(g, now) ? g.failures : (g.locked_until ? 0 : g.failures)) + 1
  if (failures >= GUARD.maxFailures) return { ...g, failures: 0, otp_id: null, locked_until: new Date(now + GUARD.lockMs).toISOString() }
  return { ...g, failures }
}

export function afterSuccess(g: Guard): Guard {
  return { ...g, otp_id: null, failures: 0, locked_until: null }
}

export const attemptsLeft = (g: Guard) => Math.max(0, GUARD.maxFailures - g.failures)

// ── Tokens ────────────────────────────────────────────────────────────────────

export const sha256 = (v: string) => createHash('sha256').update(v).digest('hex')
export const newPortalToken = () => `wbp_${randomBytes(32).toString('base64url')}`
export const PORTAL_TOKEN_RE = /^wbp_[A-Za-z0-9_-]{40,60}$/
export const PORTAL_COOKIE = 'wabek_portal'

/** HttpOnly cookie, scoped to one portal's API path (one account). */
export function portalCookie(slug: string, token: string, maxAgeSec: number, secure: boolean): string {
  return `${PORTAL_COOKIE}=${token}; HttpOnly; Path=/api/public/portal/${slug}; Max-Age=${maxAgeSec}; SameSite=Lax${secure ? '; Secure' : ''}`
}

export function clearPortalCookie(slug: string, secure: boolean): string {
  return `${PORTAL_COOKIE}=; HttpOnly; Path=/api/public/portal/${slug}; Max-Age=0; SameSite=Lax${secure ? '; Secure' : ''}`
}

/** A stored session is usable when not revoked, not expired, and for this account. */
export function sessionUsable(s: { user_id: string; expires_at: string; revoked_at: string | null } | null, accountId: string, now: number): boolean {
  if (!s) return false
  if (s.user_id !== accountId) return false
  if (s.revoked_at) return false
  const exp = Date.parse(s.expires_at)
  return Number.isFinite(exp) && exp > now
}

// ── Display helpers shared by server and page ────────────────────────────────

/** Masked number for screens: +9665••••4567. */
export function maskPhone(d: string): string {
  if (d.length < 7) return d
  return `+${d.slice(0, 4)}${'•'.repeat(Math.max(2, d.length - 8))}${d.slice(-4)}`
}

/** Text contrast on a brand colour: dark ink on light colours. */
export function inkOn(hex: string): '#04282C' | '#FFFFFF' {
  if (!HEX_RE.test(hex)) return '#04282C'
  const n = parseInt(hex.slice(1), 16)
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(c => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b
  return lum > 0.4 ? '#04282C' : '#FFFFFF'
}
