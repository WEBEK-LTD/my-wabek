/**
 * Server-side cleaning of the SEO settings object saved by the admin (pure).
 */
import { SETTING_FIELD_RE, settingsObject } from './settings-repair'

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/**
 * Caps and checks for the SEO settings object (merged over the saved one).
 * The saved value is repaired first: it used to be spread with `{ ...prev }`,
 * and when it was stored as JSON text that spread one key per character
 * ("0".."874") into seo_settings. Field names must start with a letter.
 */
export function cleanSeo(incoming: Record<string, unknown>, prev: unknown): { value: Record<string, unknown>; error?: string } {
  const out: Record<string, unknown> = { ...settingsObject(prev) }
  for (const [k, v] of Object.entries(incoming)) {
    if (!SETTING_FIELD_RE.test(k)) continue
    if (typeof v === 'string') {
      const max = k === 'robots_txt' || k === 'custom_head' || k === 'custom_head_code' ? 10000 : k.startsWith('schema_') ? 20000 : 2000
      if (k.startsWith('schema_') && v.trim()) {
        try { JSON.parse(v) } catch { return { value: out, error: `Invalid JSON in ${k}` } }
      }
      out[k] = v.slice(0, max)
    } else if (typeof v === 'boolean' || typeof v === 'number' || v === null) {
      out[k] = v
    } else if (k === 'i18n' && isObj(v)) {
      const i18n: Record<string, { title: string; description: string; template?: string }> = {}
      for (const l of ['ar', 'en', 'fr', 'tr']) {
        const d = isObj(v[l]) ? v[l] as Record<string, unknown> : {}
        const template = String(d.template ?? '').slice(0, 120)
        i18n[l] = { title: String(d.title ?? '').slice(0, 200), description: String(d.description ?? '').slice(0, 400), ...(template ? { template } : {}) }
      }
      out.i18n = i18n
    } else if (k === 'org_same_as' && Array.isArray(v)) {
      out[k] = v.filter(x => typeof x === 'string').slice(0, 20).map(x => (x as string).slice(0, 300))
    }
  }
  return { value: out }
}

