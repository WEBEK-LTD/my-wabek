// Website lead capture (#26) and chat widget hand-off (#111) — pure rules.
//
// No server imports: runs in the browser (builder preview), on the server and
// in the node:test suite (tests/lead-capture). Everything the public embed
// sends is validated here before it reaches the database.
//
//   form field definitions (builder) · submission validation + mapping
//   button / chat / style settings · allowed domains · page rules
//   UTM capture · prefilled WhatsApp text · wa.me links · hand-off codes
//   rate-limit keys
import { normalizeFieldValue, type FieldType as CrmFieldType } from '@/lib/crm/core'
import { toLatinDigits } from '@/lib/bot-text'

/* ── Shared formats ───────────────────────────────────────────────────────── */

export const PUBLIC_KEY_RE = /^[A-Za-z0-9]{16,40}$/
export const PUBLIC_ID_RE = /^[A-Za-z0-9]{10,40}$/
export const VISITOR_TOKEN_RE = /^[A-Za-z0-9]{20,64}$/
export const HANDOFF_CODE_RE = /^[A-Z0-9]{4,12}$/
export const COLOR_RE = /^#[0-9a-fA-F]{6}$/
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID_RE.test(v)

export const EMBED_LANGS = ['auto', 'en', 'ar', 'fr', 'tr'] as const
export type EmbedLang = (typeof EMBED_LANGS)[number]
const isLang = (v: unknown): v is EmbedLang => (EMBED_LANGS as readonly unknown[]).includes(v)

const ALNUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
// Hand-off codes avoid look-alikes (0/O, 1/I/L) so they survive being retyped.
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'

/** Random string from `alphabet`, using the given random bytes (crypto on the server). */
export function randomFrom(bytes: Uint8Array, length: number, alphabet = ALNUM): string {
  let out = ''
  for (let i = 0; i < length; i++) out += alphabet[bytes[i % bytes.length] % alphabet.length]
  return out
}
export const handoffCodeFrom = (bytes: Uint8Array) => randomFrom(bytes, 6, CODE_ALPHABET)

const clip = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/\u0000/g, '').trim().slice(0, max) : '')
const bool = (v: unknown, d: boolean): boolean => (typeof v === 'boolean' ? v : d)
const color = (v: unknown, d: string): string => (typeof v === 'string' && COLOR_RE.test(v) ? v.toUpperCase() : d)
const intIn = (v: unknown, min: number, max: number, d: number): number => {
  const n = typeof v === 'number' ? v : parseInt(String(v ?? ''), 10)
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : d
}

/* ── Phone / email ────────────────────────────────────────────────────────── */

/** International number as digits (E.164 without +). Accepts +, 00, spaces, dashes, brackets. */
export function normalizePhone(raw: unknown): string | null {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null
  const s = toLatinDigits(String(raw)).trim()
  if (!s || s.length > 32 || /[^0-9+\s().\-]/.test(s)) return null
  let d = s.replace(/\D/g, '')
  if (d.startsWith('00')) d = d.slice(2)
  return d.length >= 8 && d.length <= 15 && d[0] !== '0' ? d : null
}

const EMAIL_RE = /^[^\s@<>()[\]\\,;:"]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/
export function normalizeEmail(raw: unknown): string | null {
  const s = clip(raw, 200).toLowerCase()
  return s && EMAIL_RE.test(s) ? s : null
}

/* ── Form fields (builder) ────────────────────────────────────────────────── */

export const FORM_FIELD_TYPES = ['text', 'email', 'phone', 'textarea', 'select', 'number', 'date', 'checkbox'] as const
export type FormFieldType = (typeof FORM_FIELD_TYPES)[number]
/** name | phone | email | note | none | field:<crm field key> */
export type FieldMap = 'name' | 'phone' | 'email' | 'note' | 'none' | `field:${string}`

export interface FormField {
  key: string
  label: string
  type: FormFieldType
  required: boolean
  placeholder: string
  options: string[]
  map: FieldMap
}

export const FIELD_KEY_RE = /^[a-z][a-z0-9_]{0,39}$/
const CRM_KEY_RE = /^[A-Za-z0-9_.-]{1,64}$/
export const MAX_FORM_FIELDS = 25
export const MAX_VALUE_LEN: Record<FormFieldType, number> = {
  text: 200, email: 200, phone: 32, textarea: 2000, select: 80, number: 32, date: 10, checkbox: 5,
}

/** Which field types a contact attribute can take its value from. */
export const MAP_TYPES: Record<'name' | 'phone' | 'email', FormFieldType[]> = {
  name: ['text'], phone: ['phone'], email: ['email'],
}

export type FieldsError =
  | 'too_many_fields' | 'invalid_key' | 'duplicate_key' | 'invalid_label' | 'invalid_type' | 'invalid_options'
  | 'invalid_map' | 'duplicate_map' | 'map_type_mismatch' | 'phone_required'

/** Turn a label into a field key ("Your company" → "your_company"). */
export function keyFromLabel(label: string, taken: string[] = []): string {
  let base = label.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 30)
  if (!base || !/^[a-z]/.test(base)) base = `field${base ? `_${base}` : ''}`.slice(0, 30)
  let key = base
  for (let i = 2; taken.includes(key); i++) key = `${base}_${i}`
  return key
}

/**
 * Sanitise the builder's field list. A form always needs exactly one required
 * phone field mapped to the contact phone (contacts are keyed by phone);
 * name / email may each be mapped once; any field may go to a CRM custom field
 * (`field:<key>`), to the contact note, or nowhere (kept on the submission).
 */
export function sanitizeFields(raw: unknown): { ok: true; fields: FormField[] } | { ok: false; error: FieldsError; index?: number } {
  if (!Array.isArray(raw)) return { ok: false, error: 'phone_required' }
  if (raw.length > MAX_FORM_FIELDS) return { ok: false, error: 'too_many_fields' }
  const out: FormField[] = []
  const keys = new Set<string>()
  const mapped = new Set<string>()
  for (let i = 0; i < raw.length; i++) {
    const r = (raw[i] && typeof raw[i] === 'object' ? raw[i] : {}) as Record<string, unknown>
    const key = clip(r.key, 40)
    if (!FIELD_KEY_RE.test(key)) return { ok: false, error: 'invalid_key', index: i }
    if (keys.has(key)) return { ok: false, error: 'duplicate_key', index: i }
    keys.add(key)
    const label = clip(r.label, 120)
    if (!label) return { ok: false, error: 'invalid_label', index: i }
    if (!(FORM_FIELD_TYPES as readonly unknown[]).includes(r.type)) return { ok: false, error: 'invalid_type', index: i }
    const type = r.type as FormFieldType
    let options: string[] = []
    if (type === 'select') {
      const list = Array.isArray(r.options) ? r.options : []
      options = Array.from(new Set(list.map(o => clip(o, 80)).filter(Boolean)))
      if (!options.length || options.length > 50) return { ok: false, error: 'invalid_options', index: i }
    }
    const map = typeof r.map === 'string' ? r.map : 'none'
    if (map === 'name' || map === 'phone' || map === 'email') {
      if (mapped.has(map)) return { ok: false, error: 'duplicate_map', index: i }
      if (!MAP_TYPES[map].includes(type)) return { ok: false, error: 'map_type_mismatch', index: i }
      mapped.add(map)
    } else if (map.startsWith('field:')) {
      if (!CRM_KEY_RE.test(map.slice(6))) return { ok: false, error: 'invalid_map', index: i }
      if (mapped.has(map)) return { ok: false, error: 'duplicate_map', index: i }
      mapped.add(map)
    } else if (map !== 'note' && map !== 'none') return { ok: false, error: 'invalid_map', index: i }
    const required = map === 'phone' ? true : bool(r.required, false)
    out.push({ key, label, type, required, placeholder: clip(r.placeholder, 120), options, map: map as FieldMap })
  }
  if (!mapped.has('phone')) return { ok: false, error: 'phone_required' }
  return { ok: true, fields: out }
}

/** Fields a new form starts with (labels in the account language). */
export function defaultFields(labels: { name: string; phone: string; email: string; message: string }): FormField[] {
  return [
    { key: 'name', label: labels.name, type: 'text', required: true, placeholder: '', options: [], map: 'name' },
    { key: 'phone', label: labels.phone, type: 'phone', required: true, placeholder: '', options: [], map: 'phone' },
    { key: 'email', label: labels.email, type: 'email', required: false, placeholder: '', options: [], map: 'email' },
    { key: 'message', label: labels.message, type: 'textarea', required: false, placeholder: '', options: [], map: 'note' },
  ]
}

/* ── Submission validation + mapping ──────────────────────────────────────── */

export type ValueError = 'required' | 'too_long' | 'invalid_email' | 'invalid_phone' | 'invalid_number' | 'invalid_date' | 'not_an_option' | 'invalid_value'

export interface CrmFieldDef { key: string; type: CrmFieldType; options?: unknown; label?: string }

export interface MappedSubmission {
  /** Clean values by form key (what the submission row stores). */
  data: Record<string, string | boolean>
  contact: { phone: string; name: string | null; email: string | null }
  /** contacts.variables[key] values (normalised for the CRM field type). */
  variables: Record<string, string>
  /** "Label: value" lines for the contact note. */
  notes: string[]
}

function cleanValue(f: FormField, raw: unknown): { ok: true; value: string | boolean | null } | { ok: false; error: ValueError } {
  if (f.type === 'checkbox') {
    const on = raw === true || raw === 'true' || raw === 'on' || raw === '1' || raw === 1
    if (raw !== undefined && raw !== null && raw !== '' && typeof raw !== 'boolean' && !['true', 'false', 'on', 'off', '1', '0', 1, 0].includes(raw as string)) return { ok: false, error: 'invalid_value' }
    if (f.required && !on) return { ok: false, error: 'required' }
    return { ok: true, value: on }
  }
  if (raw !== undefined && raw !== null && typeof raw !== 'string' && typeof raw !== 'number') return { ok: false, error: 'invalid_value' }
  const s = raw === undefined || raw === null ? '' : String(raw).replace(/\u0000/g, '').trim()
  if (!s) return f.required ? { ok: false, error: 'required' } : { ok: true, value: null }
  if (s.length > MAX_VALUE_LEN[f.type]) return { ok: false, error: 'too_long' }
  switch (f.type) {
    case 'email': { const e = normalizeEmail(s); return e ? { ok: true, value: e } : { ok: false, error: 'invalid_email' } }
    case 'phone': { const p = normalizePhone(s); return p ? { ok: true, value: p } : { ok: false, error: 'invalid_phone' } }
    case 'number': {
      const n = toLatinDigits(s).replace(/٫/g, '.').replace(/[\s,٬]/g, '')
      return /^-?\d{1,15}(\.\d{1,6})?$/.test(n) ? { ok: true, value: String(Number(n)) } : { ok: false, error: 'invalid_number' }
    }
    case 'date': {
      const v = normalizeFieldValue({ type: 'date', options: [] }, s)
      return v.ok && v.value ? { ok: true, value: v.value } : { ok: false, error: 'invalid_date' }
    }
    case 'select': return f.options.includes(s) ? { ok: true, value: s } : { ok: false, error: 'not_an_option' }
    default: return { ok: true, value: s }
  }
}

/**
 * Validate visitor input against the form and map it onto the contact.
 * Unknown keys are ignored. CRM custom fields are normalised for their type
 * (a value the CRM field cannot take is reported on that form field).
 */
export function validateSubmission(fields: FormField[], input: unknown, crmDefs: CrmFieldDef[] = [], words: { yes: string; no: string } = { yes: 'yes', no: 'no' }):
  { ok: true; result: MappedSubmission } | { ok: false; errors: Record<string, ValueError> } {
  const values = (input && typeof input === 'object' && !Array.isArray(input) ? input : {}) as Record<string, unknown>
  const errors: Record<string, ValueError> = {}
  const data: Record<string, string | boolean> = {}
  const variables: Record<string, string> = {}
  const notes: string[] = []
  const contact: MappedSubmission['contact'] = { phone: '', name: null, email: null }
  const defs = new Map(crmDefs.map(d => [d.key, d]))
  for (const f of fields) {
    const v = cleanValue(f, Object.prototype.hasOwnProperty.call(values, f.key) ? values[f.key] : undefined)
    if (!v.ok) { errors[f.key] = v.error; continue }
    if (v.value === null) continue
    data[f.key] = v.value
    const text = typeof v.value === 'boolean' ? (v.value ? 'yes' : 'no') : v.value
    if (f.map === 'phone') contact.phone = String(v.value)
    else if (f.map === 'name') contact.name = text.slice(0, 200)
    else if (f.map === 'email') contact.email = text
    else if (f.map === 'note') notes.push(`${f.label}: ${typeof v.value === 'boolean' ? (v.value ? words.yes : words.no) : text}`)
    else if (f.map.startsWith('field:')) {
      const key = f.map.slice(6)
      const def = defs.get(key)
      const n = normalizeFieldValue(def ? { type: def.type, options: Array.isArray(def.options) ? def.options as string[] : [] } : { type: 'text', options: [] }, text)
      if (!n.ok) { errors[f.key] = n.error === 'not_a_number' ? 'invalid_number' : n.error === 'not_a_date' ? 'invalid_date' : n.error === 'not_an_option' ? 'not_an_option' : 'invalid_value'; continue }
      if (n.value !== null) variables[key] = n.value
    }
  }
  if (!Object.keys(errors).length && !contact.phone) {
    const phoneField = fields.find(f => f.map === 'phone')
    errors[phoneField?.key || 'phone'] = 'required'
  }
  if (Object.keys(errors).length) return { ok: false, errors }
  return { ok: true, result: { data, contact, variables, notes } }
}

/* ── Form settings ────────────────────────────────────────────────────────── */

export interface FormStyle { color: string; radius: number; theme: 'light' | 'dark' | 'auto'; language: EmbedLang }
export const DEFAULT_STYLE: FormStyle = { color: '#12B5BE', radius: 12, theme: 'light', language: 'auto' }

export function sanitizeStyle(raw: unknown): FormStyle {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  return {
    color: color(r.color, DEFAULT_STYLE.color),
    radius: intIn(r.radius, 0, 24, DEFAULT_STYLE.radius),
    theme: r.theme === 'dark' || r.theme === 'auto' ? r.theme : 'light',
    language: isLang(r.language) ? r.language : 'auto',
  }
}

/** https/http URL for the after-submit redirect (no javascript:, data:, …). */
export function safeRedirectUrl(raw: unknown): string | null {
  const s = clip(raw, 1000)
  if (!s) return null
  try {
    const u = new URL(s)
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : null
  } catch { return null }
}

export const sanitizeTags = (raw: unknown): string[] =>
  Array.from(new Set((Array.isArray(raw) ? raw : []).map(t => clip(t, 40)).filter(Boolean))).slice(0, 10)

/** Fill {name} in the welcome text. */
export function welcomeMessage(template: string, name: string | null): string {
  return template.replace(/\{name\}/g, (name || '').trim()).replace(/[ \t]{2,}/g, ' ').replace(/ ([,.!?،])/g, '$1').trim()
}

/* ── Floating WhatsApp button + chat widget settings ─────────────────────── */

export interface ButtonConfig {
  position: 'right' | 'left'
  color: string
  text_color: string
  label: string
  greeting: string
  prefill: string
  show_on: string[]
  hide_on: string[]
  delay_s: number
  capture_utm: boolean
  mobile: boolean
  desktop: boolean
}
export const DEFAULT_BUTTON: ButtonConfig = {
  position: 'right', color: '#25D366', text_color: '#FFFFFF', label: '', greeting: '', prefill: '',
  show_on: [], hide_on: [], delay_s: 0, capture_utm: true, mobile: true, desktop: true,
}

const patterns = (v: unknown): string[] =>
  Array.from(new Set((Array.isArray(v) ? v : typeof v === 'string' ? v.split(/\n/) : []).map(p => clip(p, 200)).filter(Boolean))).slice(0, 20)

export function sanitizeButtonConfig(raw: unknown): ButtonConfig {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  return {
    position: r.position === 'left' ? 'left' : 'right',
    color: color(r.color, DEFAULT_BUTTON.color),
    text_color: color(r.text_color, DEFAULT_BUTTON.text_color),
    label: clip(r.label, 40),
    greeting: clip(r.greeting, 160),
    prefill: clip(r.prefill, 500),
    show_on: patterns(r.show_on),
    hide_on: patterns(r.hide_on),
    delay_s: intIn(r.delay_s, 0, 120, 0),
    capture_utm: bool(r.capture_utm, true),
    mobile: bool(r.mobile, true),
    desktop: bool(r.desktop, true),
  }
}

export interface ChatConfig {
  title: string
  greeting: string
  color: string
  position: 'right' | 'left'
  ask_email: boolean
  kb_answers: boolean
  language: EmbedLang
  offline_text: string
}
export const DEFAULT_CHAT: ChatConfig = {
  title: '', greeting: '', color: '#12B5BE', position: 'right', ask_email: false, kb_answers: true, language: 'auto', offline_text: '',
}

export function sanitizeChatConfig(raw: unknown): ChatConfig {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  return {
    title: clip(r.title, 60),
    greeting: clip(r.greeting, 300),
    color: color(r.color, DEFAULT_CHAT.color),
    position: r.position === 'left' ? 'left' : 'right',
    ask_email: bool(r.ask_email, false),
    kb_answers: bool(r.kb_answers, true),
    language: isLang(r.language) ? r.language : 'auto',
    offline_text: clip(r.offline_text, 300),
  }
}

/* ── Allowed domains ──────────────────────────────────────────────────────── */

const HOST_RE = /^(\*\.)?([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/

/** "https://www.Shop.com/x" → "www.shop.com"; "*.shop.com" kept; invalid → null. */
export function normalizeDomain(raw: unknown): string | null {
  let s = clip(raw, 260).toLowerCase()
  if (!s) return null
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/[/?#].*$/, '').replace(/:\d+$/, '').replace(/\.$/, '')
  if (!s.includes('.') && s !== 'localhost') return null
  return HOST_RE.test(s) && s.length <= 253 ? s : null
}

/** Entries that are no website, as they were typed. */
export function wrongDomains(list: string[]): string[] {
  return list.map(d => d.trim()).filter(d => d && !normalizeDomain(d))
}

export function sanitizeDomains(raw: unknown): string[] {
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/[\s,]+/) : []
  return Array.from(new Set(list.map(normalizeDomain).filter((d): d is string => !!d))).slice(0, 20)
}

/**
 * Whether the snippet may run on `host`. Empty list = anywhere. "shop.com"
 * also allows "www.shop.com"; "*.shop.com" allows shop.com and any subdomain.
 */
export function hostAllowed(host: string | null | undefined, allowed: string[]): boolean {
  if (!allowed.length) return true
  const h = (host || '').toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '')
  if (!h) return false
  const bare = h.replace(/^www\./, '')
  return allowed.some(d => {
    if (d.startsWith('*.')) { const base = d.slice(2); return h === base || h.endsWith(`.${base}`) }
    const db = d.replace(/^www\./, '')
    return h === d || bare === db
  })
}

/** Host of a page URL or an Origin header ("" when it cannot be read). */
export function hostOf(url: unknown): string {
  if (typeof url !== 'string' || !url) return ''
  try { return new URL(url).hostname.toLowerCase() } catch { return '' }
}

/* ── Page rules (show on / hide on) ───────────────────────────────────────── */

function globToRegex(p: string): RegExp {
  const esc = p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')
  return new RegExp(`^${esc}$`, 'i')
}

/**
 * Whether one pattern matches the page. "/pricing" matches that path (and
 * "/pricing/"), "/blog/*" any path under it, "*checkout*" anywhere in the
 * path; a pattern with a host ("shop.com/sale*") is matched against
 * host + path. Query strings and fragments are ignored.
 */
export function pageMatches(pageUrl: string, pattern: string): boolean {
  let u: URL
  try { u = new URL(pageUrl) } catch { return false }
  const path = (u.pathname.replace(/\/+$/, '') || '/').toLowerCase()
  const p = pattern.trim().toLowerCase().replace(/^[a-z]+:\/\//, '')
  if (!p) return false
  if (p.startsWith('/') || p.startsWith('*')) {
    const pat = p.length > 1 ? p.replace(/\/+$/, '') : p
    return globToRegex(pat).test(path)
  }
  const host = u.hostname.toLowerCase()
  const target = `${host}${path === '/' ? '' : path}`
  const pat = p.replace(/\/+$/, '')
  return globToRegex(pat).test(target) || globToRegex(pat).test(target.replace(/^www\./, ''))
}

/** Show the button on this page? Hide rules win; an empty show list means every page. */
export function shouldShowOnPage(pageUrl: string, showOn: string[], hideOn: string[]): boolean {
  if (hideOn.some(p => pageMatches(pageUrl, p))) return false
  if (!showOn.length) return true
  return showOn.some(p => pageMatches(pageUrl, p))
}

/* ── UTM capture ──────────────────────────────────────────────────────────── */

export const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'] as const
export type Utm = Partial<Record<(typeof UTM_KEYS)[number] | 'referrer', string>>

/** utm_* from the page URL plus the referrer's host (only when it is another site). */
export function extractUtm(pageUrl: unknown, referrer?: unknown): Utm {
  const out: Utm = {}
  if (typeof pageUrl === 'string') {
    try {
      const u = new URL(pageUrl)
      for (const k of UTM_KEYS) {
        const v = clip(u.searchParams.get(k) || '', 100).replace(/[\r\n]+/g, ' ')
        if (v) out[k] = v
      }
      const ref = hostOf(referrer)
      if (ref && ref !== u.hostname.toLowerCase()) out.referrer = ref
    } catch { /* not a URL */ }
  }
  return out
}

/** "source=google · medium=cpc · campaign=spring · from=facebook.com" ('' when empty). */
export function utmSummary(utm: Utm): string {
  const parts: string[] = []
  for (const k of UTM_KEYS) if (utm[k]) parts.push(`${k.slice(4)}=${utm[k]}`)
  if (utm.referrer) parts.push(`from=${utm.referrer}`)
  return parts.join(' · ')
}

/** Prefilled WhatsApp text: the configured text, then the campaign details in brackets. */
export function buildPrefill(text: string, utm: Utm, opts: { captureUtm: boolean }): string {
  const base = (text || '').trim()
  const tail = opts.captureUtm ? utmSummary(utm) : ''
  if (!tail) return base
  return base ? `${base}\n\n(${tail})` : `(${tail})`
}

/** https://wa.me/<digits>?text=<…> ('' without a valid number). */
export function waMeLink(phone: string | null | undefined, text?: string | null): string {
  const p = normalizePhone(phone || '')
  if (!p) return ''
  const t = (text || '').trim()
  return t ? `https://wa.me/${p}?text=${encodeURIComponent(t.slice(0, 1500))}` : `https://wa.me/${p}`
}

/** Text the visitor sends on hand-off: their question and the reference code. */
export function handoffText(question: string, code: string, refLabel = 'Ref'): string {
  const q = (question || '').trim().slice(0, 800)
  return q ? `${q}\n\n${refLabel}: ${code}` : `${refLabel}: ${code}`
}

/* ── Chat transcript ──────────────────────────────────────────────────────── */

export interface TranscriptItem { role: 'visitor' | 'bot'; text: string; article_id?: string; at: string }
export const MAX_TRANSCRIPT = 30

export function appendTranscript(list: unknown, items: TranscriptItem[]): TranscriptItem[] {
  const prev = (Array.isArray(list) ? list : []).filter((x): x is TranscriptItem =>
    !!x && typeof x === 'object' && ((x as TranscriptItem).role === 'visitor' || (x as TranscriptItem).role === 'bot') && typeof (x as TranscriptItem).text === 'string')
  return [...prev, ...items.map(i => ({ ...i, text: i.text.slice(0, 1500) }))].slice(-MAX_TRANSCRIPT)
}

/** Plain-text summary of a widget conversation for the contact note (≤ 5000 chars). */
export function transcriptNote(p: {
  title: string; question: string; transcript: TranscriptItem[]; pageUrl?: string | null; utm: Utm; code: string
  labels: { visitor: string; bot: string; page: string; campaign: string; ref: string }
}): string {
  const lines = [p.title, '', `${p.labels.visitor}: ${p.question.trim()}`]
  const extra = p.transcript.filter(t => !(t.role === 'visitor' && t.text.trim() === p.question.trim())).slice(-10)
  for (const t of extra) lines.push(`${t.role === 'bot' ? p.labels.bot : p.labels.visitor}: ${t.text.replace(/\s+/g, ' ').slice(0, 400)}`)
  lines.push('')
  if (p.pageUrl) lines.push(`${p.labels.page}: ${p.pageUrl.slice(0, 500)}`)
  const u = utmSummary(p.utm)
  if (u) lines.push(`${p.labels.campaign}: ${u}`)
  lines.push(`${p.labels.ref}: ${p.code}`)
  return lines.join('\n').slice(0, 5000)
}

/* ── Rate-limit keys ──────────────────────────────────────────────────────── */
// One place for every limiter key of the public endpoints (all scoped by a
// salted IP hash, never the raw IP).

export const RL = {
  submitIp: (ip: string) => ({ key: `lc:sub:ip:${ip}`, max: 20, windowS: 600 }),
  submitForm: (formId: string, ip: string) => ({ key: `lc:sub:f:${formId}:${ip}`, max: 5, windowS: 600 }),
  submitFormTotal: (formId: string) => ({ key: `lc:sub:f:${formId}`, max: 300, windowS: 3600 }),
  welcomePhone: (userId: string, phone: string) => ({ key: `lc:wel:${userId}:${phone}`, max: 1, windowS: 86400 }),
  welcomeAccount: (userId: string) => ({ key: `lc:wel:${userId}`, max: 200, windowS: 3600 }),
  configIp: (ip: string) => ({ key: `lc:cfg:${ip}`, max: 120, windowS: 60 }),
  eventIp: (ip: string) => ({ key: `lc:evt:${ip}`, max: 60, windowS: 600 }),
  chatIp: (ip: string) => ({ key: `lc:chat:${ip}`, max: 40, windowS: 600 }),
  chatToken: (token: string) => ({ key: `lc:chat:t:${token}`, max: 20, windowS: 600 }),
  handoffIp: (ip: string) => ({ key: `lc:hand:${ip}`, max: 5, windowS: 600 }),
} as const

/** Language for visitor-facing texts: the setting, else the page language, else English. */
export function embedLang(setting: EmbedLang | string | null | undefined, pageLang?: string | null): 'en' | 'ar' | 'fr' | 'tr' {
  const pick = (l: string | null | undefined) => {
    const x = (l || '').toLowerCase().slice(0, 2)
    return x === 'ar' || x === 'fr' || x === 'tr' || x === 'en' ? x : null
  }
  return (setting && setting !== 'auto' ? pick(setting) : null) || pick(pageLang) || 'en'
}
