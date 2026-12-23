// Campaign helpers shared by the campaign API (create / update / send).
import { z } from 'zod'
import { supabaseAdmin } from './supabase'
import { CampaignContactFilter, cleanSegmentConditions } from './segments'
import { isMissingDbObject, warnMissingOnce } from './db-compat'
import { cleanTemplateText } from './whatsapp'

const LANG = /^[a-z]{2,3}(_[A-Z]{2,4})?$/

export const campaignTemplateFields = {
  template_name: z.string().min(1).max(512).optional(),
  // The template's approved language as listed by Meta (e.g. "ar", "en_US").
  // Omitted → sending tries 'ar', 'en', 'en_US'.
  template_language: z.string().regex(LANG).optional(),
  // Body variable values in order ({{1}}, {{2}} …, or the named params in
  // template_param_names order). Per-contact placeholders: {name}, {phone},
  // {<contact variable>} (also {{name}} …).
  template_variables: z.array(z.string().max(1024)).max(20).optional(),
  // Named-parameter templates: the parameter names, aligned with template_variables.
  template_param_names: z.array(z.string().regex(/^[a-z0-9_]{1,64}$/)).max(20).optional(),
}

/**
 * Resolve a campaign audience filter: a segment id is turned into a copy of
 * that segment's rules (the segment must belong to the account).
 */
export async function resolveContactFilter(
  db: ReturnType<typeof supabaseAdmin>,
  userId: string,
  raw: { tags?: string[]; all?: boolean; segment_id?: string; tag_operator?: 'any' | 'all' },
  segmentId?: string
): Promise<{ filter: CampaignContactFilter } | { error: string }> {
  const sid = segmentId || raw.segment_id
  if (sid) {
    const { data: seg } = await db.from('contact_segments').select('id, name, conditions, operator')
      .eq('id', sid).eq('user_id', userId).maybeSingle()
    if (!seg) return { error: 'Segment not found' }
    const conditions = cleanSegmentConditions(seg.conditions) || []
    return { filter: { segment_id: seg.id, conditions, operator: seg.operator === 'OR' ? 'OR' : 'AND' } }
  }
  const tags = (raw.tags || []).map(t => t.trim()).filter(Boolean)
  if (!tags.length) return { filter: { all: true } }
  return { filter: raw.tag_operator === 'all' ? { tags, tag_operator: 'all' } : { tags } }
}

export async function userTimeZone(db: ReturnType<typeof supabaseAdmin>, userId: string): Promise<string | null> {
  try {
    const { data } = await db.from('users').select('timezone').eq('id', userId).maybeSingle()
    return (data as { timezone?: string | null } | null)?.timezone || null
  } catch { return null }
}


// ── Scheduled time ────────────────────────────────────────────────────────────
const ISO_WITH_OFFSET = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:?\d{2})$/i
const DATETIME_LOCAL = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/

function tzOffsetMs(utcMs: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(utcMs))
  const get = (t: string) => Number(parts.find(p => p.type === t)?.value || 0)
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour') % 24, get('minute'), get('second'))
  return asUtc - utcMs
}

function validTimeZone(tz: unknown): tz is string {
  if (typeof tz !== 'string' || !tz || tz.length > 64) return false
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true } catch { return false }
}

/**
 * Parse a campaign schedule time. Accepts an ISO timestamp with offset
 * ("2026-11-20T09:00:00.000Z", "...+03:00") or a `<input type=datetime-local>`
 * value ("2026-11-20T09:00"), which is read as wall time in `timeZone`
 * (the user's profile time zone) or UTC. Returns an ISO string, or null when
 * the value is not a valid time.
 */
export function parseScheduledAt(value: unknown, timeZone?: string | null): string | null {
  if (typeof value !== 'string') return null
  const v = value.trim()
  if (ISO_WITH_OFFSET.test(v)) {
    const t = Date.parse(v)
    return Number.isFinite(t) ? new Date(t).toISOString() : null
  }
  const m = v.match(DATETIME_LOCAL)
  if (!m) return null
  const [y, mo, d, h, mi, s] = [m[1], m[2], m[3], m[4], m[5], m[6] || '0'].map(Number)
  const wall = Date.UTC(y, mo - 1, d, h, mi, s)
  if (!Number.isFinite(wall)) return null
  if (!validTimeZone(timeZone) || timeZone === 'UTC') return new Date(wall).toISOString()
  // wall time in tz → UTC (second pass handles DST edges)
  let utc = wall - tzOffsetMs(wall, timeZone)
  utc = wall - tzOffsetMs(utc, timeZone)
  return new Date(utc).toISOString()
}

// ── Template variables ────────────────────────────────────────────────────────
export interface CampaignContactVars {
  name: string | null
  phone: string
  variables: Record<string, unknown> | null
}

/**
 * Per-contact substitution in a campaign text / template variable:
 * {name} / {{name}}, {phone} / {{phone}}, and any contact.variables key
 * ({city} / {{city}}). Unknown {{placeholders}} are removed; an unknown
 * {single} brace text is left as written.
 */
export function personalize(text: string, c: CampaignContactVars, fallbackName?: string): string {
  const vars: Record<string, string> = {}
  for (const [k, v] of Object.entries(c.variables || {})) {
    if (v !== null && v !== undefined) vars[k.toLowerCase()] = String(v)
  }
  vars.name = c.name || fallbackName || c.phone
  vars.phone = c.phone
  const has = (k: string) => Object.prototype.hasOwnProperty.call(vars, k)
  return String(text || '')
    .replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (_m, a) => { const k = String(a).toLowerCase(); return has(k) ? vars[k] : '' })
    .replace(/\{([\w.-]+)\}/g, (m, b) => { const k = String(b).toLowerCase(); return has(k) ? vars[k] : m })
}

/** A template variable as it will be sent (previews show the same); an empty {placeholder} leaves no double space. */
export const cleanTemplateParam = (v: string): string => cleanTemplateText(String(v || '').replace(/ {2,}/g, ' '))

/**
 * Build the template BODY parameters for one contact.
 *  - `paramNames` set (named-parameter template, e.g. {{customer_name}}):
 *    each value is sent as `parameter_name`.
 *  - otherwise positional: values[0] → {{1}}, values[1] → {{2}} ...
 */
export function buildTemplateBodyParams(values: string[], c: CampaignContactVars, paramNames?: string[] | null): Array<{ type: string; text: string; parameter_name?: string }> {
  return values.map((raw, i) => {
    const text = cleanTemplateParam(personalize(raw, c, 'Customer'))
    const name = paramNames?.[i]
    return name ? { type: 'text', parameter_name: name, text } : { type: 'text', text }
  })
}

// ── Pre-032 databases (no campaigns.template_* columns) ───────────────────────
// Migration 032 makes sure campaigns.template_name / template_language /
// template_variables exist. Until it has run, writes that fail on a missing
// column are retried with those values inside `meta`, and readers take them
// from the column or, failing that, from `meta`.
export const CAMPAIGN_TEMPLATE_COLUMNS = ['template_name', 'template_language', 'template_variables'] as const

/** Copy of `row` with the template columns moved into `meta` (null removes the key). */
export function templateColumnsIntoMeta(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...row }
  const meta: Record<string, unknown> = { ...((row.meta as Record<string, unknown> | null) || {}) }
  for (const k of CAMPAIGN_TEMPLATE_COLUMNS) {
    if (!(k in out)) continue
    const v = out[k]
    if (v === null) delete meta[k]
    else if (v !== undefined) meta[k] = v
    delete out[k]
  }
  out.meta = meta
  return out
}

/** Campaign row with template fields resolved from the columns or `meta`. */
export function withTemplateFields<T extends Record<string, any> | null | undefined>(c: T): T {
  if (!c) return c
  const meta = (c.meta as Record<string, any> | null) || {}
  return {
    ...c,
    template_name: c.template_name ?? meta.template_name ?? null,
    template_language: c.template_language ?? meta.template_language ?? null,
    template_variables: c.template_variables ?? meta.template_variables ?? null,
  }
}

type DbResult = { data: any; error: { message: string; code?: string } | null }

/**
 * Run a campaigns insert/update; on a missing-column error (pre-032) retry
 * once with the template columns stored in `meta`.
 */
export async function writeCampaignCompat(
  row: Record<string, unknown>,
  op: (row: Record<string, unknown>) => PromiseLike<DbResult>
): Promise<DbResult> {
  const first = await op(row)
  if (!first.error || !isMissingDbObject(first.error)) return first
  if (!CAMPAIGN_TEMPLATE_COLUMNS.some(k => k in row)) return first
  warnMissingOnce('campaigns.template_* columns (stored in meta)', first.error)
  return op(templateColumnsIntoMeta(row))
}

// ── Template header / buttons + campaign media ────────────────────────────────
// A template whose HEADER is an image / video / document needs that media as
// a header parameter on every send; a TEXT header with {{1}} needs its value;
// a URL button with a dynamic suffix ({{1}}) needs the suffix. The builder
// collects these (meta.template_header_format / template_header_params /
// template_button_params, the media in campaigns.media_url).
export const TEMPLATE_HEADER_FORMATS = ['TEXT', 'IMAGE', 'VIDEO', 'DOCUMENT'] as const
export type TemplateHeaderFormat = (typeof TEMPLATE_HEADER_FORMATS)[number]

export const campaignTemplateExtraFields = {
  template_header_format: z.enum(TEMPLATE_HEADER_FORMATS).optional(),
  template_header_params: z.array(z.string().max(60)).max(1).optional(),
  template_button_params: z.array(z.object({
    index: z.number().int().min(0).max(9),
    text: z.string().min(1).max(2000),
  })).max(10).optional(),
}

/** https URL of a campaign attachment (the sender re-checks it against SSRF). */
export const campaignMediaUrl = z.string().max(2048).url().refine(u => /^https:\/\//i.test(u), 'media_url must be https')

/** Media kind from a URL's file extension (image when unknown). */
export function guessMediaType(url: string): 'image' | 'video' | 'document' | 'audio' {
  const path = String(url || '').split(/[?#]/)[0].toLowerCase()
  if (/\.(mp4|3gp|mov|m4v|webm)$/.test(path)) return 'video'
  if (/\.(pdf|docx?|xlsx?|pptx?|txt|csv|zip)$/.test(path)) return 'document'
  if (/\.(mp3|ogg|opus|aac|m4a|amr|wav)$/.test(path)) return 'audio'
  return 'image'
}

/** File name for a document header / attachment (last URL segment). */
export function mediaFileName(url: string): string {
  const last = String(url || '').split(/[?#]/)[0].split('/').pop() || ''
  try { return decodeURIComponent(last).slice(0, 120) || 'document' } catch { return last.slice(0, 120) || 'document' }
}

/** The part of a template WABEK has no field for: Meta refuses the template without its values. */
export type TemplateBlock = 'location' | 'code' | 'form' | 'products' | 'cards'
const BLOCKING_BUTTONS: Record<string, TemplateBlock> = { COPY_CODE: 'code', OTP: 'code', FLOW: 'form', MPM: 'products', SPM: 'products' }

/**
 * What a template (`components` as Meta lists them) needs besides the body variables:
 *  - headerFormat TEXT (with headerVariableCount, and headerParamName when the
 *    variable has a name), IMAGE, VIDEO or DOCUMENT (a media link on every send);
 *  - urlButtons: URL buttons with a dynamic suffix ({{1}}) need a value.
 * `blocked`: why it cannot be sent at all. `unsupported` marks templates
 * campaigns cannot fill: also catalog buttons, more than one or a named header variable.
 */
export function templateExtras(components: any[]) {
  const header = components.find((c: any) => c.type === 'HEADER')
  const headerFormat = header ? String(header.format || 'TEXT').toUpperCase() : null
  const headerText: string = header && headerFormat === 'TEXT' ? String(header.text || '') : ''
  const headerVars = (headerText.match(/\{\{\s*[a-z0-9_]+\s*\}\}/gi) || []).map(m => m.replace(/[{}\s]/g, ''))
  const headerParamName = headerVars.find(v => !/^\d+$/.test(v)) || null
  const buttons = ((components.find((c: any) => c.type === 'BUTTONS')?.buttons || []) as any[])
    .map((b, index) => ({ index, type: String(b.type || '').toUpperCase(), text: String(b.text || ''), url: String(b.url || '') }))
  const blocked: TemplateBlock | null =
    headerFormat === 'LOCATION' ? 'location'
      : headerFormat === 'PRODUCT' ? 'products'
        : components.some((c: any) => c.type === 'CAROUSEL') ? 'cards'
          : buttons.map(b => BLOCKING_BUTTONS[b.type]).find(Boolean) || null
  return {
    headerFormat,
    headerText,
    headerVariableCount: headerVars.length,
    headerParamName,
    urlButtons: buttons.filter(b => b.type === 'URL' && /\{\{\s*1\s*\}\}/.test(b.url)).map(b => ({ index: b.index, text: b.text, url: b.url })),
    blocked,
    unsupported: !!blocked || buttons.some(b => b.type === 'CATALOG') || headerVars.length > 1 || !!headerParamName,
  }
}

type Param = { type: string; text?: string; parameter_name?: string; [k: string]: unknown }

/**
 * All template components for one contact: header (media or text param),
 * body params and dynamic URL buttons. Components without parameters are
 * left out (Meta rejects an empty `parameters` array). Without a `contact`
 * (written by a person for one customer) the values are sent as typed.
 */
export function buildTemplateComponents(p: {
  bodyParams: Param[]
  headerFormat?: string | null
  headerParams?: string[] | null
  /** Name of the header variable ({{customer}}); null when it is {{1}}. */
  headerParamName?: string | null
  mediaUrl?: string | null
  /** File name of a document header; without one the end of the link. */
  mediaName?: string | null
  buttonParams?: Array<{ index: number; text: string }> | null
  contact?: CampaignContactVars
}): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = []
  const fmt = String(p.headerFormat || '').toUpperCase()
  const fill = (v: string, fallbackName: string) => (p.contact ? personalize(v, p.contact, fallbackName) : v)
  if ((fmt === 'IMAGE' || fmt === 'VIDEO' || fmt === 'DOCUMENT') && p.mediaUrl) {
    const kind = fmt.toLowerCase()
    const media: Record<string, string> = { link: p.mediaUrl }
    if (kind === 'document') media.filename = p.mediaName || mediaFileName(p.mediaUrl)
    out.push({ type: 'header', parameters: [{ type: kind, [kind]: media }] })
  } else if (fmt === 'TEXT' && p.headerParams?.length) {
    const name = p.headerParamName ? { parameter_name: p.headerParamName } : {}
    out.push({ type: 'header', parameters: p.headerParams.map(v => ({ type: 'text', ...name, text: cleanTemplateParam(fill(v, 'Customer')).slice(0, 60) })) })
  }
  if (p.bodyParams.length) out.push({ type: 'body', parameters: p.bodyParams })
  for (const b of p.buttonParams || []) {
    const text = fill(b.text, '').trim()
    if (!text) continue
    out.push({ type: 'button', sub_type: 'url', index: String(b.index), parameters: [{ type: 'text', text: text.slice(0, 2000) }] })
  }
  return out
}
