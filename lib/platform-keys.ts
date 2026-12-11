// Platform keys — server side (see lib/platform-keys-registry.ts for the list).
//
//   platformKey('META_APP_ID')  → dashboard value (decrypted) || process.env.META_APP_ID || ''
//
// Dashboard values live in system_settings under `platform_key:<NAME>`,
// sealed with lib/secret-box (AES-256-GCM, RESELLER_SECRETS_KEY, AAD bound to
// the row). They are cached for CACHE_TTL_MS per server instance; a save in
// /admin/platform-keys clears this instance's cache, other instances pick the
// change up within the TTL. When the database cannot be read (or a value
// cannot be decrypted) the env var is used — never a stale empty value.
import { supabaseAdmin } from './supabase'
import { decryptSecret, encryptSecret } from './secret-box'
import {
  PLATFORM_KEYS, SETTING_PREFIX, aadFor, describeKey, isPlatformKeyName, nameFromSettingKey,
  resolveKey, settingKeyFor, type KeySource, type KeyStatus,
} from './platform-keys-registry'

export const CACHE_TTL_MS = 30 * 1000

type Loader = () => Promise<Record<string, string>>

let cache: Record<string, string> | null = null
let cacheAt = 0
let inflight: Promise<Record<string, string>> | null = null

/** Reads and decrypts every stored platform key. Throws on database errors. */
async function loadFromDb(): Promise<Record<string, string>> {
  const { data, error } = await supabaseAdmin().from('system_settings').select('key, value').like('key', `${SETTING_PREFIX}%`)
  if (error) throw new Error(`platform_keys_read_${error.code || 'failed'}`)
  const out: Record<string, string> = {}
  for (const row of (data || []) as { key: string; value: unknown }[]) {
    const name = nameFromSettingKey(row.key)
    if (!name || !isPlatformKeyName(name)) continue
    let raw: unknown = row.value
    if (typeof raw === 'string') { try { raw = JSON.parse(raw) } catch { /* stored unquoted */ } }
    const plain = decryptSecret(raw, aadFor(name))
    if (plain) out[name] = plain
    else if (raw) console.error(`[platform-keys] ${name}: stored value could not be decrypted (RESELLER_SECRETS_KEY changed?) — using the env var`)
  }
  return out
}

let loader: Loader = loadFromDb

/** Tests only: replace the database loader (null restores it) and clear the cache. */
export function __setPlatformKeyLoader(l: Loader | null) {
  loader = l || loadFromDb
  clearPlatformKeyCache()
}

export function clearPlatformKeyCache() {
  cache = null
  cacheAt = 0
  inflight = null
}

async function stored(): Promise<Record<string, string>> {
  if (cache && Date.now() - cacheAt < CACHE_TTL_MS) return cache
  if (!inflight) {
    inflight = loader()
      .then(v => { cache = v; cacheAt = Date.now(); return v })
      .catch(e => {
        console.error('[platform-keys] could not read dashboard keys, using env vars:', (e as Error)?.message)
        // Keep the last good copy if there is one; retry in a few seconds.
        cache = cache || {}
        cacheAt = Date.now() - CACHE_TTL_MS + 5000
        return cache
      })
      .finally(() => { inflight = null })
  }
  return inflight
}

/** The active value of a platform key: dashboard, else env var, else ''. */
export async function platformKey(name: string): Promise<string> {
  const s = isPlatformKeyName(name) ? (await stored())[name] : undefined
  return resolveKey(s, process.env[name]).value
}

/** Several keys at once (one cache lookup). */
export async function platformKeys<N extends string>(names: readonly N[]): Promise<Record<N, string>> {
  const s = await stored()
  const out = {} as Record<N, string>
  for (const n of names) out[n] = resolveKey(isPlatformKeyName(n) ? s[n] : undefined, process.env[n]).value
  return out
}

export async function platformKeySource(name: string): Promise<KeySource> {
  const s = isPlatformKeyName(name) ? (await stored())[name] : undefined
  return resolveKey(s, process.env[name]).source
}

/** Masked status of every key for the admin page (no plain values). Reads the DB fresh. */
export async function platformKeyStatuses(): Promise<KeyStatus[]> {
  clearPlatformKeyCache()
  const s = await stored()
  return PLATFORM_KEYS.map(def => describeKey(def, s[def.name], process.env[def.name]))
}

/** Saves (encrypted) or removes the dashboard value of a key. */
export async function setPlatformKey(name: string, value: string | null, updatedBy?: string): Promise<void> {
  if (!isPlatformKeyName(name)) throw new Error('unknown_key')
  const db = supabaseAdmin()
  if (value === null) {
    const { error } = await db.from('system_settings').delete().eq('key', settingKeyFor(name))
    clearPlatformKeyCache()
    if (error) throw new Error('delete_failed')
    return
  }
  const sealed = encryptSecret(value, aadFor(name))
  const row: Record<string, unknown> = { key: settingKeyFor(name), value: JSON.stringify(sealed), updated_at: new Date().toISOString() }
  if (updatedBy) row.updated_by = updatedBy
  let { error } = await db.from('system_settings').upsert(row, { onConflict: 'key' })
  // Older schemas: updated_by may be missing or reference another table.
  if (error && updatedBy) {
    delete row.updated_by
    ;({ error } = await db.from('system_settings').upsert(row, { onConflict: 'key' }))
  }
  clearPlatformKeyCache()
  if (error) throw new Error('save_failed')
}
