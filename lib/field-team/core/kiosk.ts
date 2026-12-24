// Shop tablet / kiosk mode (roadmap #117) — pure rules shared by the API,
// the dashboard and the kiosk page.

export const KIOSK_MODES = ['checkin', 'loyalty', 'feedback', 'catalog'] as const
export type KioskMode = (typeof KIOSK_MODES)[number]
export const isKioskMode = (v: unknown): v is KioskMode => typeof v === 'string' && (KIOSK_MODES as readonly string[]).includes(v)

export interface KioskSettings {
  brand_color: string
  logo_url: string | null
  welcome: string | null
  idle_seconds: number
  consent_text: string | null
  signup_points: number
  catalog_category: string | null
  language: 'auto' | 'en' | 'ar' | 'fr' | 'tr'
  /** Calling code used to complete local numbers typed with a leading 0 (e.g. "966"). */
  country_code: string | null
}

export const KIOSK_DEFAULTS: KioskSettings = {
  brand_color: '#12B5BE', logo_url: null, welcome: null, idle_seconds: 60, consent_text: null, signup_points: 0, catalog_category: null, language: 'auto', country_code: null,
}

const hex = (v: unknown) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : null)
const str = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null)
const int = (v: unknown, min: number, max: number, d: number) => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN
  return Number.isInteger(n) ? Math.max(min, Math.min(max, n)) : d
}
const httpsUrl = (v: unknown) => (typeof v === 'string' && /^https:\/\/[^\s"'<>]{4,500}$/.test(v.trim()) ? v.trim() : null)

/** Settings JSON from storage / a request (unknown keys dropped, ranges clamped). */
export function sanitizeKioskSettings(raw: unknown, base: KioskSettings = KIOSK_DEFAULTS): KioskSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const has = (k: string) => r[k] !== undefined
  return {
    brand_color: has('brand_color') ? hex(r.brand_color) || base.brand_color : base.brand_color,
    logo_url: has('logo_url') ? httpsUrl(r.logo_url) : base.logo_url,
    welcome: has('welcome') ? str(r.welcome, 200) : base.welcome,
    idle_seconds: has('idle_seconds') ? int(r.idle_seconds, 15, 600, base.idle_seconds) : base.idle_seconds,
    consent_text: has('consent_text') ? str(r.consent_text, 600) : base.consent_text,
    signup_points: has('signup_points') ? int(r.signup_points, 0, 100000, base.signup_points) : base.signup_points,
    catalog_category: has('catalog_category') ? str(r.catalog_category, 80) : base.catalog_category,
    language: has('language') && ['auto', 'en', 'ar', 'fr', 'tr'].includes(String(r.language)) ? r.language as KioskSettings['language'] : base.language,
    country_code: has('country_code') ? (typeof r.country_code === 'string' && /^\d{1,4}$/.test(r.country_code.replace(/\D/g, '')) ? r.country_code.replace(/\D/g, '') : null) : base.country_code,
  }
}

/** The first setting of a request that cannot be used as sent ({ field, code }), or null. Empty means "none" or the default. */
export function kioskSettingsProblem(raw: unknown): { field: string; code: string } | null {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const given = (k: string) => r[k] !== undefined && r[k] !== null && String(r[k]).trim() !== ''
  const whole = (k: string, min: number, max: number) => { const n = Number(r[k]); return Number.isInteger(n) && n >= min && n <= max }
  if (given('brand_color') && !hex(r.brand_color)) return { field: 'brand_color', code: 'invalid_color' }
  if (given('logo_url') && !httpsUrl(r.logo_url)) return { field: 'logo_url', code: 'invalid_logo' }
  if (given('idle_seconds') && !whole('idle_seconds', 15, 600)) return { field: 'idle_seconds', code: 'invalid_idle' }
  if (given('signup_points') && !whole('signup_points', 0, 100000)) return { field: 'signup_points', code: 'invalid_points' }
  if (given('country_code') && !/^\d{1,4}$/.test(String(r.country_code).replace(/\D/g, ''))) return { field: 'country_code', code: 'invalid_country_code' }
  return null
}

export function sanitizeModes(raw: unknown): KioskMode[] {
  if (!Array.isArray(raw)) return []
  return KIOSK_MODES.filter(m => raw.includes(m))
}

/** 6-digit pairing code (no leading zero so it reads as a number). */
export function pairCode(rand: () => number): string {
  return String(100000 + Math.floor(rand() * 900000))
}
export const PAIR_CODE_TTL_MIN = 15
export const isPairCode = (v: unknown): v is string => typeof v === 'string' && /^[1-9]\d{5}$/.test(v.replace(/\s/g, ''))

/** A staff PIN to leave kiosk mode: 4–8 digits. */
export const isExitPin = (v: unknown): v is string => typeof v === 'string' && /^\d{4,8}$/.test(v)

/** Client submission id from the tablet (uuid-ish, used for offline de-duplication). */
export const isClientId = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(v)

/**
 * Phone digits (8–15, E.164) from what a customer typed. With the shop's country code a local
 * number ("0501234567" or "501234567") is completed; "+" or "00" means it is typed in full.
 */
export function kioskPhone(raw: unknown, defaultCc?: string | null): string | null {
  if (typeof raw !== 'string') return null
  let d = raw.replace(/[٠-٩]/g, c => String(c.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, c => String(c.charCodeAt(0) - 0x6f0)).replace(/[^\d+]/g, '')
  if (d.startsWith('+')) d = d.slice(1)
  else if (d.startsWith('00')) d = d.slice(2)
  else if (defaultCc && /^\d{1,4}$/.test(defaultCc)) {
    // Local numbers have at most 10 digits (11 in Brazil and China); a longer one already has its country code.
    const local = defaultCc === '55' || defaultCc === '86' ? 11 : 10
    if (d.startsWith('0')) d = defaultCc + d.slice(1)
    else if (d.length <= local && !(d.startsWith(defaultCc) && d.length - defaultCc.length >= 8)) d = defaultCc + d
  }
  d = d.replace(/\D/g, '')
  return d.length >= 8 && d.length <= 15 && !d.startsWith('0') ? d : null
}

/** How long a queued (offline) submission is kept before it is dropped. */
export const OFFLINE_MAX_AGE_MS = 7 * 86400_000
/** Submissions older than this are stored but no WhatsApp message is sent for them. */
export const OFFLINE_NO_MESSAGE_AFTER_MS = 6 * 3600_000

/** A submission that never finished on the server (it stopped halfway) may be taken over after this time. */
export const CLAIM_TIMEOUT_MS = 90_000

export interface QueuedSubmission { client_id: string; mode: KioskMode; created_at: string; payload: Record<string, unknown>; tries: number }

/** Offline queue housekeeping: drop expired / malformed items, keep order, cap size. */
export function pruneQueue(items: unknown, now: number = Date.now(), cap = 500): QueuedSubmission[] {
  if (!Array.isArray(items)) return []
  const seen = new Set<string>()
  const out: QueuedSubmission[] = []
  for (const it of items) {
    const q = it as QueuedSubmission
    if (!q || !isClientId(q.client_id) || !isKioskMode(q.mode) || seen.has(q.client_id)) continue
    const t = Date.parse(q.created_at)
    if (Number.isNaN(t) || now - t > OFFLINE_MAX_AGE_MS) continue
    seen.add(q.client_id)
    out.push({ client_id: q.client_id, mode: q.mode, created_at: q.created_at, payload: q.payload && typeof q.payload === 'object' ? q.payload : {}, tries: Number(q.tries) || 0 })
  }
  return out.slice(-cap)
}

/** Back-off before retrying a queued submission (ms): 5 s, 10 s, 20 s … max 5 min. */
export const retryDelay = (tries: number) => Math.min(300_000, 5000 * 2 ** Math.max(0, Math.min(tries, 10)))
