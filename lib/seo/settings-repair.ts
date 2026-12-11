/**
 * Repair of SEO settings objects read from system_settings (pure, isomorphic).
 *
 * How `seo_settings` got corrupted in production: /api/admin/settings stores
 * a key it has not seen before as a JSON-encoded *string*. When such a string
 * reached /api/admin/seo, the save merged the new fields over the stored value
 * with `{ ...prev }`, and spreading a string gives one key per character
 * ("0": "{", "1": "\"", …). The admin page then loaded that object, spread it
 * into its form and saved it back, so the 875 character keys stayed next to
 * the real fields.
 *
 * Every read goes through `repairSettingsObject` (strings are JSON-parsed,
 * character keys dropped and, when they spell a JSON object, merged back
 * under the real keys), and every SEO save path rejects keys that do not
 * start with a letter.
 */

export type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)

/** Field names a settings object may hold: start with a letter (never "0", "1"…). */
export const SETTING_FIELD_RE = /^[a-z][a-z0-9_]{0,59}$/
const NUMERIC_KEY = /^\d+$/

export interface RepairResult {
  value: Obj
  /** True when the stored value was not a clean object. */
  repaired: boolean
  /** What was wrong: 'string' (JSON text), 'char_keys' (n keys "0".."n"), 'not_object'. */
  problems: string[]
  /** Number of character keys removed. */
  charKeys: number
}

/** JSON-parses a string up to 3 times (doubly encoded values), else returns it unchanged. */
function parseDeep(v: unknown): unknown {
  let cur = v
  for (let i = 0; i < 3 && typeof cur === 'string'; i++) {
    const s = cur.trim()
    if (!s || !/^[[{"]/.test(s)) break
    try { cur = JSON.parse(s) } catch { break }
  }
  return cur
}

/**
 * Turns whatever is stored under a settings key into a clean object.
 * Real fields always win over fields recovered from character keys.
 */
export function repairSettingsObject(raw: unknown): RepairResult {
  const problems: string[] = []
  let v = raw
  if (typeof v === 'string') {
    const parsed = parseDeep(v)
    if (parsed !== v) problems.push('string')
    v = parsed
  }
  if (v === null || v === undefined) return { value: {}, repaired: false, problems, charKeys: 0 }
  if (!isObj(v)) return { value: {}, repaired: true, problems: [...problems, 'not_object'], charKeys: 0 }

  const keys = Object.keys(v)
  const charKeys = keys.filter(k => NUMERIC_KEY.test(k))
  if (!charKeys.length) return { value: v, repaired: problems.length > 0, problems, charKeys: 0 }

  problems.push('char_keys')
  const clean: Obj = {}
  for (const k of keys) if (!NUMERIC_KEY.test(k)) clean[k] = v[k]

  // The character keys may spell the JSON of an older version of the object.
  const chars = charKeys.map(Number).sort((a, b) => a - b)
  const contiguous = chars.every((n, i) => n === i)
  if (contiguous && chars.every(n => typeof v[String(n)] === 'string')) {
    const text = chars.map(n => v[String(n)] as string).join('')
    const recovered = parseDeep(text)
    if (isObj(recovered)) {
      const inner = repairSettingsObject(recovered).value
      for (const [k, val] of Object.entries(inner)) if (!(k in clean) && SETTING_FIELD_RE.test(k)) clean[k] = val
    }
  }
  return { value: clean, repaired: true, problems, charKeys: charKeys.length }
}

/** Clean object for a settings value (shorthand). */
export const settingsObject = (raw: unknown): Obj => repairSettingsObject(raw).value

/** True when the stored value needs a repair. */
export const isCorruptedSettings = (raw: unknown): boolean => repairSettingsObject(raw).repaired

/** Drops keys that are not valid field names (character keys, odd input) from an incoming patch. */
export function cleanIncomingFields(v: Obj): { value: Obj; dropped: string[] } {
  const out: Obj = {}
  const dropped: string[] = []
  for (const [k, val] of Object.entries(v)) {
    if (SETTING_FIELD_RE.test(k)) out[k] = val
    else dropped.push(k)
  }
  return { value: out, dropped }
}

/** Arrays stored as JSON text are parsed; anything else that is not an array → []. */
export function settingsArray(raw: unknown): unknown[] {
  const v = parseDeep(raw)
  return Array.isArray(v) ? v : []
}

/** system_settings keys whose value must always be stored as a JSON object. */
export const SEO_OBJECT_KEYS = ['seo_settings', 'webmaster_settings', 'brand_settings', 'seo_pages'] as const
