/**
 * SEO Doctor fixers (pure). A fix becomes a plan of path-level changes inside
 * system_settings values; applying writes `after`, undoing writes `before`
 * back when the value is still the one the fix wrote (otherwise a conflict is
 * reported). Values are repaired (settings-repair.ts) before every write.
 */
import { defaultRobotsTxt, SEO_LANGS, type SeoLang } from '../config'
import { focusKeyword, trackedKeywordDefaults, STALE_TRACKED_KEYWORDS, containsKeyword } from '../keywords'
import { PAGE_META, DESC_MAX, DESC_MIN, TITLE_MAX } from '../page-meta'
import { normalizeRedirect, type RedirectRule } from '../redirects'
import { repairSettingsObject, settingsArray } from '../settings-repair'
import type { FixChange, FixPlan, FixSpec } from './types'

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)

/** Raw values of the settings keys fixes touch. */
export interface FixState {
  seo_settings?: unknown
  webmaster_settings?: unknown
  brand_settings?: unknown
  seo_pages?: unknown
  seo_redirects?: unknown
  seo_tracked_keywords?: unknown
}
export const FIX_KEYS = ['seo_settings', 'webmaster_settings', 'brand_settings', 'seo_pages', 'seo_redirects', 'seo_tracked_keywords'] as const
type FixKey = typeof FIX_KEYS[number]
const ARRAY_KEYS: FixKey[] = ['seo_redirects', 'seo_tracked_keywords']

/** Clean value of a key: objects repaired, arrays parsed. */
export function cleanValue(key: string, raw: unknown): unknown {
  return ARRAY_KEYS.includes(key as FixKey) ? settingsArray(raw) : repairSettingsObject(raw).value
}

/** Deep equality where null, undefined and '' all mean "not set". */
export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === '' || a === undefined) a = null
  if (b === '' || b === undefined) b = null
  if (a === b) return true
  if (a == null || b == null) return (a ?? null) === (b ?? null)
  if (typeof a !== typeof b) return false
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((x, i) => deepEqual(x, b[i]))
  if (isObj(a) && isObj(b)) {
    const ka = Object.keys(a).filter(k => a[k] !== undefined)
    const kb = Object.keys(b).filter(k => b[k] !== undefined)
    return ka.length === kb.length && ka.every(k => deepEqual(a[k], b[k]))
  }
  return false
}

/* ── JSON paths: object keys, or `@from:<path>` for the redirect with that source ── */

const FROM = '@from:'
export function getAt(root: unknown, path: string[]): unknown {
  let cur: unknown = root
  for (const seg of path) {
    if (seg.startsWith(FROM)) {
      cur = Array.isArray(cur) ? cur.find(r => isObj(r) && r.from === seg.slice(FROM.length)) ?? null : null
    } else cur = isObj(cur) ? cur[seg] ?? null : null
    if (cur === null) return null
  }
  return cur ?? null
}

/** Copy of `root` with `value` at `path` (null or '' deletes; empty parent objects are dropped). */
export function setAt(root: unknown, path: string[], value: unknown): unknown {
  if (!path.length) return value
  const [seg, ...rest] = path
  if (seg.startsWith(FROM)) {
    const from = seg.slice(FROM.length)
    const arr = Array.isArray(root) ? root : []
    const i = arr.findIndex(r => isObj(r) && r.from === from)
    const next = rest.length ? setAt(i >= 0 ? arr[i] : {}, rest, value) : value
    if (next === null || next === undefined || next === '') return arr.filter((_, j) => j !== i)
    return i >= 0 ? arr.map((r, j) => (j === i ? next : r)) : [...arr, next]
  }
  const obj: Obj = isObj(root) ? { ...root } : {}
  const next = rest.length ? setAt(obj[seg], rest, value) : value
  if (next === null || next === undefined || next === '' || (isObj(next) && !Object.keys(next).length)) delete obj[seg]
  else obj[seg] = next
  return obj
}

/* ── page title / description templates ── */

const clipWords = (s: string, max: number) => {
  if (s.length <= max) return s
  const cut = s.slice(0, max - 1)
  const sp = cut.lastIndexOf(' ')
  return (sp > max * 0.6 ? cut.slice(0, sp) : cut).replace(/[\s,;:·–-]+$/, '') + '…'
}

const PAD: Record<SeoLang, string[]> = {
  en: ['A practical guide from the WABEK team.', 'WABEK is the WhatsApp-first CRM for sales, commerce and support.', 'Inbox, campaigns, orders and AI in one place.'],
  ar: ['دليل عملي من فريق WABEK.', 'WABEK نظام CRM يبدأ من واتساب للمبيعات والتجارة والدعم.', 'صندوق الوارد والحملات والطلبات والذكاء الاصطناعي في مكان واحد.'],
  fr: ['Un guide pratique de l’équipe WABEK.', 'WABEK est le CRM pensé pour WhatsApp : vente, commerce et support.', 'Boîte de réception, campagnes, commandes et IA réunies.'],
  tr: ['WABEK ekibinden pratik bir rehber.', 'WABEK; satış, e-ticaret ve destek için WhatsApp öncelikli CRM’dir.', 'Gelen kutusu, kampanyalar, siparişler ve yapay zekâ tek yerde.'],
}

export interface PageTextInput { path: string; lang: SeoLang; title?: string; description?: string; h1?: string; siteName?: string }

/** Deterministic title/description within the limits, in the page's language. */
export function templateMeta(i: PageTextInput): { title: string; description: string } {
  const own = PAGE_META[i.path]?.[i.lang]
  if (own) return { ...own }
  const site = i.siteName || 'WABEK'
  const suffix = ` | ${site}`
  const base = (i.h1 || i.title || site).replace(new RegExp(`\\s*[|·–-]\\s*${site}\\s*$`), '').trim()
  const title = base.length + suffix.length <= TITLE_MAX ? base + suffix : clipWords(base, TITLE_MAX)
  let description = (i.description || '').trim()
  for (const pad of PAD[i.lang]) if (description.length < DESC_MIN) description = (description ? description.replace(/[.。]?$/, '.') + ' ' : '') + pad
  description = clipWords(description, DESC_MAX)
  return { title, description }
}

/** Problems with a proposed title / description (lengths, language, focus keyword). */
export function metaProblems(lang: SeoLang, path: string, title?: string, description?: string): string[] {
  const out: string[] = []
  const arabic = (s: string) => /[؀-ۿ]/.test(s)
  const kw = focusKeyword(path, lang)
  if (title !== undefined) {
    if (!title.trim()) out.push('title empty')
    if (title.length > TITLE_MAX) out.push(`title longer than ${TITLE_MAX}`)
    if (lang === 'ar' ? !arabic(title) : arabic(title)) out.push('title language')
    if (kw && !containsKeyword(title, kw, lang)) out.push('title without focus keyword')
  }
  if (description !== undefined) {
    if (description.length < DESC_MIN - 20 || description.length > DESC_MAX) out.push(`description not ${DESC_MIN - 20}–${DESC_MAX}`)
    if (lang === 'ar' ? !arabic(description) : arabic(description)) out.push('description language')
  }
  return out
}

/* ── plans ── */

const show = (v: unknown) => (v === null || v === undefined || v === '' ? '—' : typeof v === 'string' ? v : JSON.stringify(v))
const change = (state: FixState, key: FixKey, path: string[], after: unknown): FixChange =>
  ({ key, path, before: getAt(cleanValue(key, state[key]), path), after })

/**
 * Turns a fix into changes. `values` carries generated text for `page_meta`
 * (AI or template, produced by the caller) so the preview and the apply write
 * the same thing.
 */
export function planFix(state: FixState, spec: FixSpec, values?: { title?: string; description?: string }, siteUrl = 'https://waabek.com'): FixPlan {
  const changes: FixChange[] = []
  const preview: FixPlan['preview'] = []
  const push = (c: FixChange, label: string) => {
    if (deepEqual(c.before, c.after)) return
    changes.push(c)
    preview.push({ label, before: show(c.before), after: show(c.after) })
  }

  switch (spec.type) {
    case 'repair_settings': {
      const key = spec.key as FixKey
      if (!FIX_KEYS.includes(key)) return { spec, changes, preview, error: 'unknown key' }
      const r = repairSettingsObject(state[key])
      if (r.repaired) {
        changes.push({ key, path: [], before: state[key] ?? null, after: r.value })
        preview.push({ label: spec.key, before: `${r.problems.join(', ')}${r.charKeys ? ` (${r.charKeys} character keys)` : ''}`, after: `${Object.keys(r.value).length} fields` })
      }
      break
    }
    case 'set_seo_field':
      if (!/^[a-z][a-z0-9_]{0,59}$/.test(spec.field)) return { spec, changes, preview, error: 'bad field' }
      push(change(state, 'seo_settings', [spec.field], spec.value), spec.field)
      break
    case 'set_i18n_default':
      if (spec.title !== undefined) push(change(state, 'seo_settings', ['i18n', spec.lang, 'title'], spec.title), `title (${spec.lang})`)
      if (spec.description !== undefined) push(change(state, 'seo_settings', ['i18n', spec.lang, 'description'], spec.description), `description (${spec.lang})`)
      break
    case 'reset_robots':
      push(change(state, 'seo_settings', ['robots_txt'], ''), 'robots.txt (SEO)')
      push(change(state, 'webmaster_settings', ['robots_txt'], ''), 'robots.txt (Integrations)')
      if (changes.length) preview.push({ label: 'robots.txt', before: '(custom)', after: defaultRobotsTxt(siteUrl) })
      break
    case 'page_meta': {
      if (!/^\/[A-Za-z0-9\-._~/%]*$/.test(spec.path)) return { spec, changes, preview, error: 'bad path' }
      for (const f of spec.fields) {
        const v = values?.[f]
        if (!v) return { spec, changes, preview, error: `no ${f} generated` }
        push(change(state, 'seo_pages', [spec.path, f, spec.lang], v), `${f} (${spec.lang}) ${spec.path}`)
      }
      break
    }
    case 'add_redirect': {
      const rule = normalizeRedirect({ from: spec.from, to: spec.to, status: 301, active: true })
      if (!rule) return { spec, changes, preview, error: 'invalid redirect' }
      push(change(state, 'seo_redirects', [FROM + rule.from], rule), rule.from)
      // The stored rule is an object: show only where the address leads.
      preview.forEach(p => { if (p.label === rule.from) p.after = rule.to })
      break
    }
    case 'page_flag': {
      if (!/^\/[A-Za-z0-9\-._~/%]*$/.test(spec.path)) return { spec, changes, preview, error: 'bad path' }
      const value = spec.value === false || spec.value === '' ? null : spec.value
      push(change(state, 'seo_pages', [spec.path, spec.flag], value), `${spec.flag} ${spec.path}`)
      break
    }
    case 'tracked_keywords': {
      const cur = settingsArray(state.seo_tracked_keywords).filter(isObj) as Obj[]
      const kept = cur.filter(k => !STALE_TRACKED_KEYWORDS.includes(String(k.kw)))
      const have = new Set(kept.map(k => `${k.kw}|${k.lang || ''}`))
      const added = trackedKeywordDefaults().filter(k => !have.has(`${k.kw}|${k.lang}`))
      const after = [...kept, ...added]
      if (!deepEqual(cur, after)) {
        changes.push({ key: 'seo_tracked_keywords', path: [], before: cur, after })
        preview.push({ label: 'tracked keywords', before: `${cur.length} (${cur.length - kept.length} outdated)`, after: `${after.length} (+${added.length})` })
      }
      break
    }
    default:
      return { spec, changes, preview, error: 'unknown fix' }
  }
  return { spec, changes, preview, ...(changes.length ? {} : { noop: true }) }
}

/** New values of the touched keys after applying (or undoing) changes, plus conflicts on undo. */
export function applyChanges(state: FixState, changes: FixChange[], direction: 'apply' | 'undo'): { values: Partial<Record<FixKey, unknown>>; conflicts: FixChange[] } {
  const values: Partial<Record<FixKey, unknown>> = {}
  const conflicts: FixChange[] = []
  for (const c of direction === 'apply' ? changes : [...changes].reverse()) {
    const key = c.key as FixKey
    const current = key in values ? values[key] : (c.path.length ? cleanValue(key, state[key]) : state[key] ?? null)
    if (direction === 'undo') {
      const now = c.path.length ? getAt(current, c.path) : current
      if (!deepEqual(now, c.after)) { conflicts.push(c); continue }
    }
    values[key] = setAt(current, c.path, direction === 'apply' ? c.after : c.before)
  }
  return { values, conflicts }
}

/** Languages a page_meta fix may target. */
export const isFixLang = (v: unknown): v is SeoLang => typeof v === 'string' && (SEO_LANGS as readonly string[]).includes(v)

/** Redirect list after a fix (type helper for callers). */
export type Redirects = RedirectRule[]

/** A fix spec sent by the browser, checked field by field (null when invalid). */
export function parseFixSpec(v: unknown): FixSpec | null {
  if (!isObj(v) || typeof v.type !== 'string') return null
  const s = (x: unknown, max = 300) => (typeof x === 'string' && x.length <= max ? x : null)
  const path = (x: unknown) => { const p = s(x); return p && /^\/[A-Za-z0-9\-._~/%]*$/.test(p) ? p : null }
  switch (v.type) {
    case 'repair_settings': return FIX_KEYS.includes(v.key as FixKey) ? { type: 'repair_settings', key: v.key as string } : null
    case 'set_seo_field': {
      const field = s(v.field, 60)
      if (!field || !/^[a-z][a-z0-9_]{0,59}$/.test(field)) return null
      const value = v.value
      if (!(typeof value === 'string' && value.length <= 2000) && typeof value !== 'boolean') return null
      return { type: 'set_seo_field', field, value }
    }
    case 'set_i18n_default': {
      if (!isFixLang(v.lang)) return null
      const title = v.title === undefined ? undefined : s(v.title, 200)
      const description = v.description === undefined ? undefined : s(v.description, 400)
      if (title === null || description === null) return null
      return { type: 'set_i18n_default', lang: v.lang, ...(title !== undefined ? { title } : {}), ...(description !== undefined ? { description } : {}) }
    }
    case 'reset_robots': return { type: 'reset_robots' }
    case 'tracked_keywords': return { type: 'tracked_keywords' }
    case 'page_meta': {
      const p = path(v.path)
      const fields = Array.isArray(v.fields) ? v.fields.filter((f): f is 'title' | 'description' => f === 'title' || f === 'description') : []
      return p && isFixLang(v.lang) && fields.length ? { type: 'page_meta', path: p, lang: v.lang, fields: Array.from(new Set(fields)) } : null
    }
    case 'add_redirect': {
      const from = path(v.from)
      const to = s(v.to, 500)
      return from && to ? { type: 'add_redirect', from, to } : null
    }
    case 'page_flag': {
      const p = path(v.path)
      if (!p || !['noindex', 'exclude_sitemap', 'canonical'].includes(String(v.flag))) return null
      const value = v.value
      if (!(value === null || typeof value === 'boolean' || (typeof value === 'string' && value.length <= 500))) return null
      return { type: 'page_flag', path: p, flag: v.flag as 'noindex' | 'exclude_sitemap' | 'canonical', value }
    }
    default: return null
  }
}
