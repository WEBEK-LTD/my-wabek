import { supabaseAdmin } from './supabase'
import { limitedNumber, type NumberSetting } from './setting-limits'

const cache = new Map<string, { found: boolean; value: unknown; at: number }>()
const CACHE_TTL = 60 * 1000 // 1 minute

// ── Keys that are internal state, not configuration ──────────────────────────
// One-time login tokens, OAuth state/tokens: never cached, never listed, and
// never writable through the generic admin settings endpoint.
// platform_key: — encrypted platform keys, managed only by /admin/platform-keys
// (lib/platform-keys.ts).
// wix_sent_/wix_booking_start_/job_ — notes of the jobs themselves, thousands of rows.
const RESERVED_PREFIXES = ['magic_login_', 'wix_link_', 'meta_oauth_', 'platform_key:', 'wix_sent_', 'wix_booking_start_', 'job_ok_', 'job_told_']
const RESERVED_KEYS = new Set(['gsc_oauth'])

export function isReservedSettingKey(key: string): boolean {
  return RESERVED_KEYS.has(key) || RESERVED_PREFIXES.some(p => key.startsWith(p))
}

/**
 * One setting, or `defaultValue` when it is not saved. Reads its own row only: the
 * table also holds one row per message sent to Wix shoppers, and a query without a
 * key stops at the API's row limit, so settings behind it looked as if not saved.
 */
export async function getSetting(key: string, defaultValue: unknown = null, maxAgeMs = CACHE_TTL): Promise<unknown> {
  if (isReservedSettingKey(key)) return defaultValue
  let entry = cache.get(key)
  if (!entry || Date.now() - entry.at > maxAgeMs) {
    try {
      const { data, error } = await supabaseAdmin().from('system_settings').select('value').eq('key', key).maybeSingle()
      if (error) throw error
      let value: unknown = data?.value
      try { value = JSON.parse(value as string) } catch { /* not JSON text: the value as it is */ }
      entry = { found: !!data, value, at: Date.now() }
      cache.set(key, entry)
    } catch (e) {
      // The database did not answer: the last value we know is better than the default.
      console.error(`[settings] reading ${key} failed:`, (e as { message?: string })?.message)
    }
  }
  return entry?.found ? entry.value : defaultValue
}

/** A number of Admin → Settings: the default when it is not saved, never outside its limits. */
export async function settingNumber(key: NumberSetting): Promise<number> {
  return limitedNumber(key, await getSetting(key, null))
}

/** A saved object, also when an old import stored it as text inside text; {} when it is something else. */
export function settingObject(value: unknown): Record<string, unknown> {
  let v = value
  if (typeof v === 'string') { try { v = JSON.parse(v) } catch { return {} } }
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
}

/** After saving settings: this server instance reads them again (others within CACHE_TTL). */
export function clearSettingsCache() { cache.clear() }

// ── Secret redaction for values sent to the browser ──────────────────────────
export const REDACTED_PREFIX = '••••'

const SECRET_NAME = /(password|passwd|secret|token|api_?key|private|_key$|^key$|credential)/i

export function isSecretFieldName(name: string): boolean {
  return SECRET_NAME.test(name)
}

export function maskSecret(v: unknown): string {
  const s = typeof v === 'string' ? v : JSON.stringify(v ?? '')
  if (!s) return ''
  return REDACTED_PREFIX + (s.length > 8 ? s.slice(-4) : '')
}

export function isRedactedPlaceholder(v: unknown): boolean {
  return typeof v === 'string' && v.startsWith(REDACTED_PREFIX)
}

/** Deep-copies `value`, replacing every secret-named field with a mask. */
export function redactSecrets(value: unknown, keyName = ''): unknown {
  // Booleans/numbers under secret-ish names (e.g. require_strong_password) are
  // flags, not secrets.
  if (keyName && isSecretFieldName(keyName) &&
      ((typeof value === 'string' && value !== '') || (value && typeof value === 'object'))) {
    return maskSecret(value)
  }
  if (Array.isArray(value)) return value.map(v => redactSecrets(v))
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      // A JSON text that was once spread into the object, one character per key:
      // put together it is the old value with its password.
      if (/^\d+$/.test(k) && typeof v === 'string' && v.length <= 2) continue
      out[k] = redactSecrets(v, k)
    }
    return out
  }
  return value
}

/**
 * Reverses redaction on an incoming value: wherever the client sent back a
 * mask placeholder, the previously stored value is kept.
 */
export function restoreRedacted(incoming: unknown, existing: unknown): unknown {
  if (isRedactedPlaceholder(incoming)) return existing
  if (incoming && typeof incoming === 'object' && !Array.isArray(incoming)) {
    const prev = (existing && typeof existing === 'object' ? existing : {}) as Record<string, unknown>
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(incoming as Record<string, unknown>)) out[k] = restoreRedacted(v, prev[k])
    return out
  }
  return incoming
}
